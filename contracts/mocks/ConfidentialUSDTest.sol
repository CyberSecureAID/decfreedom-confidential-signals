// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @notice ERC-7984 confidential test token with an open faucet. Testnet only.
contract ConfidentialUSDTest is ERC7984, ZamaMultiChainConfig {
    uint64 public constant FAUCET_AMOUNT = 1_000 * 1e6; // 1,000 cUSD (6 decimals)
    mapping(address => uint256) public lastFaucet;

    constructor() ERC7984("Confidential USD Test", "cUSDt", "") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mints FAUCET_AMOUNT to the caller, once per hour.
    function faucet() external {
        require(block.timestamp - lastFaucet[msg.sender] >= 1 hours, "faucet: wait");
        lastFaucet[msg.sender] = block.timestamp;
        _mint(msg.sender, FHE.asEuint64(FAUCET_AMOUNT));
    }
}
