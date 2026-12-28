import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import { network } from 'hardhat';
import { keccak256, parseEventLogs, toHex } from 'viem';

// Prices use 8 decimals, like Chainlink.
const P = (usd: number) => BigInt(Math.round(usd * 1e8));
const PAIR = keccak256(toHex('SOL/USD'));
const FEE = 10_000_000n; // 10 cUSDt (6 decimals)
const DAY = 24n * 3600n;

enum Status {
  Open,
  Sealed,
  Finalized,
}
enum Result {
  Pending,
  Win,
  Loss,
  NotFilled,
  Invalid,
}

void describe('ConfidentialSignals', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const [owner, analyst, follower, stranger, keeper] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();

  let token: Awaited<ReturnType<typeof viem.deployContract<'ConfidentialUSDTest'>>>;
  let feed: Awaited<ReturnType<typeof viem.deployContract<'MockPriceFeed'>>>;
  let signals: Awaited<ReturnType<typeof viem.deployContract<'ConfidentialSignals'>>>;

  const encrypt3 = async (user: `0x${string}`, entry: bigint, stop: bigint, target: bigint) => {
    const enc = await fhevm.client.encryptValues({
      values: [
        { type: 'euint64', value: entry },
        { type: 'euint64', value: stop },
        { type: 'euint64', value: target },
      ],
      contractAddress: signals.address,
      userAddress: user,
    });
    return { h: enc.encryptedValues as unknown as [`0x${string}`, `0x${string}`, `0x${string}`], proof: enc.inputProof };
  };

  const publish = async (isLong: boolean, entry: number, stop: number, target: number, duration = DAY) => {
    const { h, proof } = await encrypt3(analyst.account.address, P(entry), P(stop), P(target));
    const hash = await signals.write.publishSignal([PAIR, isLong, Number(duration), h[0], h[1], h[2], proof], {
      account: analyst.account,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    const logs = parseEventLogs({ abi: signals.abi, logs: receipt.logs, eventName: 'SignalPublished' });
    return logs[0].args.id as bigint;
  };

  const setPrice = async (usd: number) => {
    await feed.write.setAnswer([P(usd)], { account: owner.account });
  };

  const pokeBy = async (id: bigint, who = keeper) => {
    await signals.write.poke([id], { account: who.account });
  };

  const sealAndFinalize = async (id: bigint, who = keeper) => {
    await signals.write.seal([id], { account: who.account });
    const s = await signals.read.getSignal([id]);
    const outcomeHandle = s[8];
    const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicUint8WithSignatures({
      euint8: outcomeHandle,
    });
    await signals.write.finalize(
      [id, checkSignaturesArgs.handlesList, checkSignaturesArgs.abiEncodedCleartexts, checkSignaturesArgs.decryptionProof],
      { account: who.account },
    );
    return Number(clearValue) as Result;
  };

  const decrypt64 = async (handle: `0x${string}`, user: `0x${string}`) =>
    fhevm.helpers.decryptUint64({ euint64: handle, contractAddress: signals.address, userAddress: user });

  before(async function () {
    token = await viem.deployContract('ConfidentialUSDTest');
    feed = await viem.deployContract('MockPriceFeed', [8, 'SOL / USD', P(100)]);
    signals = await viem.deployContract('ConfidentialSignals', [token.address, owner.account.address]);
    await signals.write.setFeed([PAIR, feed.address], { account: owner.account });
    await signals.write.registerAnalyst(['Helios', FEE], { account: analyst.account });
  });

  void it('rejects publishing on an unknown pair and duplicate registration', async function () {
    const { h, proof } = await encrypt3(analyst.account.address, P(100), P(90), P(115));
    await assert.rejects(
      signals.write.publishSignal([keccak256(toHex('NOPE/USD')), true, Number(DAY), h[0], h[1], h[2], proof], {
        account: analyst.account,
      }),
    );
    await assert.rejects(signals.write.registerAnalyst(['Helios again', FEE], { account: analyst.account }));
  });

  void it('rejects publishing from a non-analyst', async function () {
    const { h, proof } = await encrypt3(stranger.account.address, P(100), P(90), P(115));
    await assert.rejects(
      signals.write.publishSignal([PAIR, true, Number(DAY), h[0], h[1], h[2], proof], { account: stranger.account }),
    );
  });

  void it('analyst can decrypt their own levels, strangers cannot view', async function () {
    const id = await publish(true, 100, 95, 110);
    const handles = await signals.read.getSignalHandles([id]);
    assert.equal(await decrypt64(handles[0], analyst.account.address), P(100));
    assert.equal(await decrypt64(handles[1], analyst.account.address), P(95));
    assert.equal(await decrypt64(handles[2], analyst.account.address), P(110));
    await assert.rejects(signals.write.viewSignal([id], { account: stranger.account }));
    // and a stranger cannot decrypt the raw handles either (no ACL)
    await assert.rejects(decrypt64(handles[0], stranger.account.address));
  });

  void it('paying follower decrypts the real levels', async function () {
    await token.write.faucet({ account: follower.account });
    const until = BigInt(await networkHelpers.time.latest()) + 3600n;
    await token.write.setOperator([signals.address, Number(until)], { account: follower.account });
    await signals.write.subscribe([analyst.account.address], { account: follower.account });

    const sub = await signals.read.subscriptionOf([follower.account.address, analyst.account.address]);
    const paid = await fhevm.helpers.decryptBool({
      ebool: sub[1],
      contractAddress: signals.address,
      userAddress: follower.account.address,
    });
    assert.equal(paid, true);

    const id = await publish(true, 100, 95, 110);
    await signals.write.viewSignal([id], { account: follower.account });
    const v = await signals.read.viewOf([id, follower.account.address]);
    assert.equal(await decrypt64(v.entry, follower.account.address), P(100));
    assert.equal(await decrypt64(v.stop, follower.account.address), P(95));
    assert.equal(await decrypt64(v.target, follower.account.address), P(110));

    // the analyst received the fee (encrypted balance)
    const bal = await token.read.confidentialBalanceOf([analyst.account.address]);
    const clear = await fhevm.helpers.decryptUint64({
      euint64: bal,
      contractAddress: token.address,
      userAddress: analyst.account.address,
    });
    assert.equal(clear, FEE);
  });

  void it('follower with insufficient balance gets a subscription that decrypts to zeros', async function () {
    // stranger never used the faucet: transfer moves 0, paid = false, levels read as 0
    const until = BigInt(await networkHelpers.time.latest()) + 3600n;
    await token.write.setOperator([signals.address, Number(until)], { account: stranger.account });
    await signals.write.subscribe([analyst.account.address], { account: stranger.account });

    const id = await publish(true, 100, 95, 110);
    await signals.write.viewSignal([id], { account: stranger.account });
    const v = await signals.read.viewOf([id, stranger.account.address]);
    assert.equal(await decrypt64(v.entry, stranger.account.address), 0n);
    assert.equal(await decrypt64(v.stop, stranger.account.address), 0n);
    assert.equal(await decrypt64(v.target, stranger.account.address), 0n);
  });

  void it('long: fill then target => Win, public outcome, levels stay private', async function () {
    await setPrice(104);
    const id = await publish(true, 100, 95, 110);
    await setPrice(99.5); // crosses entry
    await pokeBy(id);
    await setPrice(111); // crosses target
    await pokeBy(id);
    await networkHelpers.time.increase(Number(DAY) + 1);
    const r = await sealAndFinalize(id);
    assert.equal(r, Result.Win);
    const s = await signals.read.getSignal([id]);
    assert.equal(s[6], Status.Finalized);
    assert.equal(s[7], Result.Win);
    const a = await signals.read.analysts([analyst.account.address]);
    assert.equal(a[4], 1); // wins
  });

  void it('long: fill then stop => Loss', async function () {
    await setPrice(104);
    const id = await publish(true, 100, 95, 110);
    await setPrice(100); // touches entry exactly
    await pokeBy(id);
    await setPrice(94);
    await pokeBy(id);
    await setPrice(120); // too late, already stopped
    await pokeBy(id);
    await networkHelpers.time.increase(Number(DAY) + 1);
    assert.equal(await sealAndFinalize(id), Result.Loss);
  });

  void it('target touched before the fill does not count', async function () {
    await setPrice(104);
    const id = await publish(true, 100, 95, 110);
    await setPrice(112); // target zone, but never filled
    await pokeBy(id);
    await setPrice(105);
    await pokeBy(id);
    await networkHelpers.time.increase(Number(DAY) + 1);
    assert.equal(await sealAndFinalize(id), Result.NotFilled);
  });

  void it('filled signal that expires between its levels closes at the last price: Win when in profit', async function () {
    await setPrice(100);
    const id = await publish(true, 100, 95, 110); // long, filled at publish
    await setPrice(103); // between entry and target
    await pokeBy(id);
    await networkHelpers.time.increase(Number(DAY) + 1);
    assert.equal(await sealAndFinalize(id), Result.Win);
  });

  void it('filled signal that expires between its levels closes at the last price: Loss when under water', async function () {
    await setPrice(100);
    const id = await publish(false, 100, 105, 90); // short, filled at publish
    await setPrice(102); // against the short, stop not touched
    await pokeBy(id);
    await networkHelpers.time.increase(Number(DAY) + 1);
    assert.equal(await sealAndFinalize(id), Result.Loss);
  });

  void it('expiring exactly at the entry price is a Loss (no free wins)', async function () {
    await setPrice(100);
    const id = await publish(true, 100, 95, 110);
    await setPrice(100); // a poke at the entry fills it; price never moves
    await pokeBy(id);
    await networkHelpers.time.increase(Number(DAY) + 1);
    assert.equal(await sealAndFinalize(id), Result.Loss);
  });

  void it('stop and target in the same range => Loss (conservative)', async function () {
    await setPrice(100); // starts at entry => filled on first poke
    const id = await publish(true, 100, 95, 110);
    await setPrice(100.5);
    await pokeBy(id);
    await setPrice(94); // range [94,100.5] touches stop
    await pokeBy(id);
    await setPrice(120);
    await pokeBy(id);
    await networkHelpers.time.increase(Number(DAY) + 1);
    assert.equal(await sealAndFinalize(id), Result.Loss);
  });

  void it('short: fill then target => Win', async function () {
    await setPrice(96);
    const id = await publish(false, 100, 105, 90);
    await setPrice(101);
    await pokeBy(id);
    await setPrice(89);
    await pokeBy(id);
    await networkHelpers.time.increase(Number(DAY) + 1);
    assert.equal(await sealAndFinalize(id), Result.Win);
  });

  void it('inconsistent levels are flagged Invalid at settlement', async function () {
    await setPrice(100);
    const id = await publish(true, 100, 105, 110); // stop above entry on a long
    await setPrice(111);
    await pokeBy(id);
    await networkHelpers.time.increase(Number(DAY) + 1);
    assert.equal(await sealAndFinalize(id), Result.Invalid);
  });

  void it('analyst can close early; strangers cannot seal before expiry', async function () {
    await setPrice(100);
    const id = await publish(true, 100, 95, 110);
    await setPrice(111);
    await assert.rejects(signals.write.seal([id], { account: stranger.account }));
    assert.equal(await sealAndFinalize(id, analyst), Result.Win);
    await assert.rejects(signals.write.poke([id], { account: keeper.account }));
  });

  void it('finalize rejects a mismatched handle or a forged proof', async function () {
    await setPrice(100);
    const id = await publish(true, 100, 95, 110);
    await networkHelpers.time.increase(Number(DAY) + 1);
    await signals.write.seal([id], { account: keeper.account });
    const s = await signals.read.getSignal([id]);
    const { checkSignaturesArgs } = await fhevm.helpers.decryptPublicUint8WithSignatures({ euint8: s[8] });
    // wrong handle
    await assert.rejects(
      signals.write.finalize(
        [id, [`0x${'11'.repeat(32)}`], checkSignaturesArgs.abiEncodedCleartexts, checkSignaturesArgs.decryptionProof],
        { account: keeper.account },
      ),
    );
    // forged cleartext (claims Win)
    const forged = `0x${'0'.repeat(63)}1` as `0x${string}`;
    await assert.rejects(
      signals.write.finalize([id, checkSignaturesArgs.handlesList, forged, checkSignaturesArgs.decryptionProof], {
        account: keeper.account,
      }),
    );
    // genuine proof passes
    await signals.write.finalize(
      [id, checkSignaturesArgs.handlesList, checkSignaturesArgs.abiEncodedCleartexts, checkSignaturesArgs.decryptionProof],
      { account: keeper.account },
    );
  });

  void it('a renewal that does not pay replaces the paid flag (no free extension)', async function () {
    // follower is paid; drain nothing but renew from stranger-like state: simulate by renewing with operator but
    // transferring to an analyst with a huge fee the follower cannot cover
    const [, , , , , rich] = await viem.getWalletClients();
    await signals.write.registerAnalyst(['Whale', 10_000_000_000_000n], { account: rich.account }); // 10M cUSDt
    const until = BigInt(await networkHelpers.time.latest()) + 3600n;
    await token.write.setOperator([signals.address, Number(until)], { account: follower.account });
    await signals.write.subscribe([rich.account.address], { account: follower.account });
    const sub = await signals.read.subscriptionOf([follower.account.address, rich.account.address]);
    const paid = await fhevm.helpers.decryptBool({ ebool: sub[1], contractAddress: signals.address, userAddress: follower.account.address });
    assert.equal(paid, false);
  });

  void it('owner cannot swap the oracle under an open signal', async function () {
    await setPrice(100);
    const id = await publish(true, 100, 95, 110);
    const rogue = await viem.deployContract('MockPriceFeed', [8, 'ROGUE', P(999)]);
    await signals.write.setFeed([PAIR, rogue.address], { account: owner.account });
    const s = await signals.read.getSignal([id]);
    assert.equal(s[9].toLowerCase(), feed.address.toLowerCase());
    await signals.write.setFeed([PAIR, feed.address], { account: owner.account });
  });

  void it('expired subscription cannot view', async function () {
    const id = await publish(true, 100, 95, 110);
    await networkHelpers.time.increase(31 * 24 * 3600);
    await assert.rejects(signals.write.viewSignal([id], { account: follower.account }));
  });

  void it('owner can pause publishing', async function () {
    await signals.write.setPublishingPaused([true], { account: owner.account });
    await assert.rejects(publish(true, 100, 95, 110));
    await signals.write.setPublishingPaused([false], { account: owner.account });
    await assert.rejects(signals.write.setPublishingPaused([true], { account: stranger.account }));
  });
});
