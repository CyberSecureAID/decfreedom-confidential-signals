// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Minimal Chainlink AggregatorV3 surface used for settlement prices.
interface IPriceFeed {
    function decimals() external view returns (uint8);
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

/**
 * @title ConfidentialSignals
 * @notice Verifiable trading track records without revealing the strategy.
 *
 * An analyst publishes a signal whose entry, stop and target prices are FHE-encrypted
 * (Zama Protocol). Only paying followers can decrypt the levels. Settlement runs on the
 * encrypted levels against a public price feed, so the chain can prove whether a signal
 * won or lost while the levels themselves never become public.
 *
 * What stays encrypted (forever, unless the analyst chooses otherwise):
 *   - entry / stop / target of every signal
 *   - whether a given follower actually paid (the fee transfer uses ERC-7984 confidential tokens)
 * What is public:
 *   - who the analyst is, which pair, long/short, when it was published, when it expires
 *   - the final outcome of each signal (win / loss / not filled / invalid), verified by KMS signatures
 *   - the running score of each analyst
 *
 * Trust model:
 *   - Price feed: a Chainlink-style aggregator chosen per pair by the contract owner. The feed
 *     learns nothing about the levels; it only supplies public prices.
 *   - Owner: can register pairs/feeds and pause publishing. Cannot read levels, cannot forge outcomes.
 *   - Zama KMS: decrypts the sealed outcome; the result is verified on-chain with checkSignatures.
 *
 * Prices use 8 decimals (Chainlink convention). euint64 holds up to ~1.8e11 USD, enough for any pair.
 */
contract ConfidentialSignals is ZamaMultiChainConfig, Ownable2Step, ReentrancyGuard {
    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------

    enum Status {
        Open, // accepting price pokes
        Sealed, // outcome computed and made publicly decryptable, awaiting KMS proof
        Finalized // outcome verified on-chain
    }

    enum Result {
        Pending,
        Win, // target reached before stop, or expired filled on the profitable side of the entry
        Loss, // stop reached before target, or expired filled on the losing side of the entry
        NotFilled, // price never touched entry before expiry
        Invalid // analyst published inconsistent levels (e.g. stop above entry on a long)
    }

    struct Analyst {
        string name;
        uint64 monthlyFee; // in confidential-token units (6 decimals for cUSDC-style tokens); 0 = free
        bool active;
        uint32 published;
        uint32 wins;
        uint32 losses;
        uint32 notFilled;
        uint32 invalid;
    }

    struct Subscription {
        uint48 until; // plaintext expiry; public knows *that* someone subscribed, not whether they paid
        ebool paid; // encrypted: true only if the fee transfer moved the full amount
    }

    struct Signal {
        address analyst;
        bytes32 pair;
        IPriceFeed feed; // snapshot at publish time: a later setFeed cannot change an open signal's oracle
        bool isLong;
        uint48 publishedAt;
        uint48 expiresAt;
        uint64 lastPrice; // public price at last poke (8 decimals)
        Status status;
        Result result;
        // encrypted state
        euint64 entry;
        euint64 stop;
        euint64 target;
        ebool valid;
        ebool filled;
        ebool hitTarget;
        ebool hitStop;
        euint8 outcome;
    }

    struct SignalView {
        euint64 entry;
        euint64 stop;
        euint64 target;
    }

    // ---------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------

    IERC7984 public immutable PAYMENT_TOKEN;
    uint48 public constant SUBSCRIPTION_PERIOD = 30 days;
    uint48 public constant MIN_DURATION = 10 minutes;
    uint48 public constant MAX_DURATION = 30 days;

    bool public publishingPaused;

    mapping(bytes32 pair => IPriceFeed) public feeds;
    bytes32[] public pairs;

    mapping(address => Analyst) public analysts;
    address[] public analystList;

    Signal[] private _signals;
    mapping(uint256 signalId => mapping(address follower => SignalView)) private _views;
    mapping(address follower => mapping(address analyst => Subscription)) private _subs;

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------

    event FeedSet(bytes32 indexed pair, address feed);
    event AnalystRegistered(address indexed analyst, string name, uint64 monthlyFee);
    event AnalystUpdated(address indexed analyst, string name, uint64 monthlyFee, bool active);
    event Subscribed(address indexed follower, address indexed analyst, uint48 until);
    event SignalPublished(
        uint256 indexed id, address indexed analyst, bytes32 indexed pair, bool isLong, uint48 expiresAt, uint64 refPrice
    );
    event SignalPoked(uint256 indexed id, uint64 price, uint256 updatedAt);
    event SignalSealed(uint256 indexed id, bytes32 outcomeHandle);
    event SignalFinalized(uint256 indexed id, address indexed analyst, Result result);
    event SignalViewed(uint256 indexed id, address indexed follower);

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------

    error UnknownPair();
    error UnknownAnalyst();
    error AnalystInactive();
    error AlreadyRegistered();
    error BadDuration();
    error BadStatus();
    error NotExpired();
    error NotAllowed();
    error NoSubscription();
    error StalePrice();
    error BadPrice();
    error HandleMismatch();
    error Paused();
    error BadName();

    constructor(address paymentToken, address initialOwner) Ownable(initialOwner) {
        PAYMENT_TOKEN = IERC7984(paymentToken);
    }

    // ---------------------------------------------------------------------
    // Admin
    // ---------------------------------------------------------------------

    /// @notice Registers (or replaces) the price feed for a pair, e.g. keccak256("SOL/USD").
    function setFeed(bytes32 pair, address feed) external onlyOwner {
        if (address(feeds[pair]) == address(0)) pairs.push(pair);
        feeds[pair] = IPriceFeed(feed);
        emit FeedSet(pair, feed);
    }

    function setPublishingPaused(bool paused) external onlyOwner {
        publishingPaused = paused;
    }

    // ---------------------------------------------------------------------
    // Analysts
    // ---------------------------------------------------------------------

    function registerAnalyst(string calldata name, uint64 monthlyFee) external {
        Analyst storage a = analysts[msg.sender];
        if (bytes(a.name).length != 0) revert AlreadyRegistered();
        if (bytes(name).length == 0 || bytes(name).length > 48) revert BadName();
        a.name = name;
        a.monthlyFee = monthlyFee;
        a.active = true;
        analystList.push(msg.sender);
        emit AnalystRegistered(msg.sender, name, monthlyFee);
    }

    function updateAnalyst(string calldata name, uint64 monthlyFee, bool active) external {
        Analyst storage a = analysts[msg.sender];
        if (bytes(a.name).length == 0) revert UnknownAnalyst();
        if (bytes(name).length == 0 || bytes(name).length > 48) revert BadName();
        a.name = name;
        a.monthlyFee = monthlyFee;
        a.active = active;
        emit AnalystUpdated(msg.sender, name, monthlyFee, active);
    }

    // ---------------------------------------------------------------------
    // Subscriptions
    // ---------------------------------------------------------------------

    /**
     * @notice Subscribes the caller to an analyst for SUBSCRIPTION_PERIOD, paying the fee in the
     *         confidential payment token. The caller must have set this contract as operator on the token.
     * @dev    The amount actually transferred is encrypted; the contract records an encrypted `paid`
     *         flag (transferred == fee). Unpaid subscriptions decrypt to zeros when viewing signals,
     *         so a failed payment never leaks a level and never reverts the transaction in a way that
     *         would reveal the follower's balance.
     */
    function subscribe(address analyst) external nonReentrant {
        Analyst storage a = analysts[analyst];
        if (bytes(a.name).length == 0) revert UnknownAnalyst();
        if (!a.active) revert AnalystInactive();

        Subscription storage s = _subs[msg.sender][analyst];
        ebool paid;
        if (a.monthlyFee == 0) {
            paid = FHE.asEbool(true);
        } else {
            euint64 fee = FHE.asEuint64(a.monthlyFee);
            FHE.allowTransient(fee, address(PAYMENT_TOKEN));
            euint64 transferred = PAYMENT_TOKEN.confidentialTransferFrom(msg.sender, analyst, fee);
            paid = FHE.eq(transferred, a.monthlyFee);
        }

        uint48 base = s.until > block.timestamp ? s.until : uint48(block.timestamp);
        s.until = base + SUBSCRIPTION_PERIOD;
        // The latest payment decides access. OR-ing with an old flag would let a paid follower extend for free
        // with failing transfers; replacing it means an early renewal with insufficient balance loses access
        // (the follower can simply renew again with funds).
        s.paid = paid;
        FHE.allowThis(s.paid);
        FHE.allow(s.paid, msg.sender);

        emit Subscribed(msg.sender, analyst, s.until);
    }

    function subscriptionOf(address follower, address analyst) external view returns (uint48 until, ebool paid) {
        Subscription storage s = _subs[follower][analyst];
        return (s.until, s.paid);
    }

    // ---------------------------------------------------------------------
    // Signals
    // ---------------------------------------------------------------------

    /**
     * @notice Publishes a signal with encrypted entry / stop / target (8 decimals).
     * @param pair      keccak256 of the pair name, must have a registered feed
     * @param isLong    direction
     * @param duration  seconds until expiry (MIN_DURATION..MAX_DURATION)
     */
    function publishSignal(
        bytes32 pair,
        bool isLong,
        uint48 duration,
        externalEuint64 entryExt,
        externalEuint64 stopExt,
        externalEuint64 targetExt,
        bytes calldata inputProof
    ) external returns (uint256 id) {
        if (publishingPaused) revert Paused();
        Analyst storage a = analysts[msg.sender];
        if (bytes(a.name).length == 0) revert UnknownAnalyst();
        if (!a.active) revert AnalystInactive();
        if (address(feeds[pair]) == address(0)) revert UnknownPair();
        if (duration < MIN_DURATION || duration > MAX_DURATION) revert BadDuration();

        id = _create(
            pair,
            isLong,
            duration,
            FHE.fromExternal(entryExt, inputProof),
            FHE.fromExternal(stopExt, inputProof),
            FHE.fromExternal(targetExt, inputProof)
        );
    }

    function _create(bytes32 pair, bool isLong, uint48 duration, euint64 entry, euint64 stop, euint64 target)
        private
        returns (uint256 id)
    {
        // Consistency check on encrypted data: long => stop < entry < target, short => target < entry < stop.
        ebool valid = isLong
            ? FHE.and(FHE.lt(stop, entry), FHE.lt(entry, target))
            : FHE.and(FHE.lt(target, entry), FHE.lt(entry, stop));
        valid = FHE.and(valid, FHE.gt(entry, 0));

        id = _signals.length;
        _signals.push();
        Signal storage s = _signals[id];
        s.analyst = msg.sender;
        s.pair = pair;
        s.isLong = isLong;
        s.publishedAt = uint48(block.timestamp);
        s.expiresAt = uint48(block.timestamp) + duration;
        s.feed = feeds[pair];
        (s.lastPrice,) = _readFeed(s.feed);
        s.entry = entry;
        s.stop = stop;
        s.target = target;
        s.valid = valid;
        s.filled = FHE.asEbool(false);
        s.hitTarget = FHE.asEbool(false);
        s.hitStop = FHE.asEbool(false);

        FHE.allowThis(entry);
        FHE.allowThis(stop);
        FHE.allowThis(target);
        FHE.allowThis(valid);
        FHE.allowThis(s.filled);
        FHE.allowThis(s.hitTarget);
        FHE.allowThis(s.hitStop);
        // The analyst can always read their own levels and the validity flag.
        FHE.allow(entry, msg.sender);
        FHE.allow(stop, msg.sender);
        FHE.allow(target, msg.sender);
        FHE.allow(valid, msg.sender);

        analysts[msg.sender].published += 1;
        emit SignalPublished(id, msg.sender, pair, isLong, s.expiresAt, s.lastPrice);
    }

    /**
     * @notice Advances a signal with the latest feed price. Anyone can call it (keepers, followers,
     *         the analyst). All logic runs on encrypted levels; nothing about them is revealed.
     *
     * Fill and hit detection use the price range between the previous poke and this one, so a
     * level crossed between two pokes still counts. If stop and target are both inside the same
     * range the stop wins (conservative for the analyst).
     */
    function poke(uint256 id) external {
        Signal storage s = _signal(id);
        if (s.status != Status.Open) revert BadStatus();
        if (block.timestamp > s.expiresAt) revert BadStatus();

        (uint64 price, uint256 updatedAt) = _readFeed(s.feed);
        if (updatedAt < s.publishedAt) revert StalePrice();

        uint64 lo = price < s.lastPrice ? price : s.lastPrice;
        uint64 hi = price > s.lastPrice ? price : s.lastPrice;
        s.lastPrice = price;

        _advance(s, lo, hi);
        emit SignalPoked(id, price, updatedAt);
    }

    /**
     * @notice Seals a signal: computes the encrypted outcome and makes it publicly decryptable.
     *         Callable by anyone once expired, or by the analyst at any time (closing early).
     *         A final poke is folded in so the last price counts.
     */
    function seal(uint256 id) external {
        Signal storage s = _signal(id);
        if (s.status != Status.Open) revert BadStatus();
        if (block.timestamp <= s.expiresAt && msg.sender != s.analyst) revert NotExpired();

        (uint64 price, uint256 updatedAt) = _readFeed(s.feed);
        if (updatedAt >= s.publishedAt) {
            uint64 lo = price < s.lastPrice ? price : s.lastPrice;
            uint64 hi = price > s.lastPrice ? price : s.lastPrice;
            s.lastPrice = price;
            _advance(s, lo, hi);
        }

        // outcome, highest priority last: invalid > stop (loss) > target (win) > expired open (mark to market) > not filled.
        // A filled signal that expires between its levels is closed at the last price: Win if it is on the
        // profitable side of the entry, Loss otherwise. All of it computed on ciphertexts.
        euint64 last = FHE.asEuint64(s.lastPrice);
        ebool inProfit = s.isLong ? FHE.gt(last, s.entry) : FHE.lt(last, s.entry);
        euint8 win = FHE.asEuint8(uint8(Result.Win));
        euint8 loss = FHE.asEuint8(uint8(Result.Loss));
        euint8 o = FHE.select(s.filled, FHE.select(inProfit, win, loss), FHE.asEuint8(uint8(Result.NotFilled)));
        o = FHE.select(s.hitTarget, win, o);
        o = FHE.select(s.hitStop, loss, o);
        o = FHE.select(s.valid, o, FHE.asEuint8(uint8(Result.Invalid)));
        FHE.allowThis(o);
        FHE.makePubliclyDecryptable(o);
        s.outcome = o;
        s.status = Status.Sealed;
        emit SignalSealed(id, euint8.unwrap(o));
    }

    /**
     * @notice Finalizes a sealed signal with the KMS public-decryption proof of its outcome.
     *         Anyone can relay the proof; the contract verifies the KMS signatures.
     */
    function finalize(uint256 id, bytes32[] calldata handles, bytes calldata cleartexts, bytes calldata proof)
        external
    {
        Signal storage s = _signal(id);
        if (s.status != Status.Sealed) revert BadStatus();
        if (handles.length != 1 || handles[0] != euint8.unwrap(s.outcome)) revert HandleMismatch();

        FHE.checkSignatures(handles, cleartexts, proof);
        uint8 clear = abi.decode(cleartexts, (uint8));
        if (clear == 0 || clear > uint8(Result.Invalid)) revert BadPrice();

        Result r = Result(clear);
        s.result = r;
        s.status = Status.Finalized;

        Analyst storage a = analysts[s.analyst];
        if (r == Result.Win) a.wins += 1;
        else if (r == Result.Loss) a.losses += 1;
        else if (r == Result.NotFilled) a.notFilled += 1;
        else a.invalid += 1;

        emit SignalFinalized(id, s.analyst, r);
    }

    /**
     * @notice Grants the caller decryptable handles of a signal's levels. Paying subscribers of the
     *         analyst receive the real levels; anyone else receives encrypted zeros. The selection
     *         itself happens on encrypted data, so the chain never reveals which case applied.
     */
    function viewSignal(uint256 id) external returns (euint64 entry, euint64 stop, euint64 target) {
        Signal storage s = _signal(id);
        if (msg.sender == s.analyst) return (s.entry, s.stop, s.target);

        Subscription storage sub = _subs[msg.sender][s.analyst];
        if (sub.until < block.timestamp || !FHE.isInitialized(sub.paid)) revert NoSubscription();

        euint64 zero = FHE.asEuint64(0);
        entry = FHE.select(sub.paid, s.entry, zero);
        stop = FHE.select(sub.paid, s.stop, zero);
        target = FHE.select(sub.paid, s.target, zero);
        // User decryption requires the contract itself to be allowed on the handle as well.
        FHE.allowThis(entry);
        FHE.allowThis(stop);
        FHE.allowThis(target);
        FHE.allow(entry, msg.sender);
        FHE.allow(stop, msg.sender);
        FHE.allow(target, msg.sender);

        _views[id][msg.sender] = SignalView(entry, stop, target);
        emit SignalViewed(id, msg.sender);
    }

    // ---------------------------------------------------------------------
    // Reads
    // ---------------------------------------------------------------------

    function signalCount() external view returns (uint256) {
        return _signals.length;
    }

    function getSignal(uint256 id)
        external
        view
        returns (
            address analyst,
            bytes32 pair,
            bool isLong,
            uint48 publishedAt,
            uint48 expiresAt,
            uint64 lastPrice,
            Status status,
            Result result,
            bytes32 outcomeHandle,
            address feed
        )
    {
        Signal storage s = _signal(id);
        return (
            s.analyst,
            s.pair,
            s.isLong,
            s.publishedAt,
            s.expiresAt,
            s.lastPrice,
            s.status,
            s.result,
            euint8.unwrap(s.outcome),
            address(s.feed)
        );
    }

    /// @notice Encrypted handles of a signal (only decryptable by whoever the ACL allows).
    function getSignalHandles(uint256 id)
        external
        view
        returns (euint64 entry, euint64 stop, euint64 target, ebool valid)
    {
        Signal storage s = _signal(id);
        return (s.entry, s.stop, s.target, s.valid);
    }

    /// @notice Handles previously granted to `follower` through viewSignal.
    function viewOf(uint256 id, address follower) external view returns (SignalView memory) {
        return _views[id][follower];
    }

    function analystCount() external view returns (uint256) {
        return analystList.length;
    }

    function pairCount() external view returns (uint256) {
        return pairs.length;
    }

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------

    function _signal(uint256 id) private view returns (Signal storage) {
        if (id >= _signals.length) revert BadStatus();
        return _signals[id];
    }

    /// @dev Reads a feed and normalises to 8 decimals.
    function _readFeed(IPriceFeed f) private view returns (uint64 price, uint256 updatedAt) {
        if (address(f) == address(0)) revert UnknownPair();
        (, int256 answer,, uint256 upd,) = f.latestRoundData();
        if (answer <= 0) revert BadPrice();
        uint8 d = f.decimals();
        uint256 p = uint256(answer);
        if (d > 8) p = p / (10 ** (d - 8));
        else if (d < 8) p = p * (10 ** (8 - d));
        if (p > type(uint64).max) revert BadPrice();
        return (uint64(p), upd);
    }

    /// @dev Updates encrypted fill / hit flags given the public price range [lo, hi] since last poke.
    function _advance(Signal storage s, uint64 lo, uint64 hi) private {
        ebool touchedEntry = FHE.and(FHE.ge(s.entry, lo), FHE.le(s.entry, hi));
        ebool filled = FHE.or(s.filled, touchedEntry);

        ebool tgtTouched = s.isLong ? FHE.le(s.target, hi) : FHE.ge(s.target, lo);
        ebool stpTouched = s.isLong ? FHE.ge(s.stop, lo) : FHE.le(s.stop, hi);

        ebool stillOpen = FHE.not(FHE.or(s.hitTarget, s.hitStop));
        ebool newStop = FHE.and(stillOpen, FHE.and(filled, stpTouched));
        ebool newTarget = FHE.and(stillOpen, FHE.and(filled, FHE.and(tgtTouched, FHE.not(stpTouched))));

        s.filled = filled;
        s.hitStop = FHE.or(s.hitStop, newStop);
        s.hitTarget = FHE.or(s.hitTarget, newTarget);
        FHE.allowThis(s.filled);
        FHE.allowThis(s.hitStop);
        FHE.allowThis(s.hitTarget);
    }
}
