// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// @notice Chainlink-compatible feed whose price is set by its owner. Used for tests and the demo pair.
contract MockPriceFeed {
    uint8 public immutable decimals;
    string public description;
    address public owner;
    int256 private _answer;
    uint256 private _updatedAt;
    uint80 private _round;

    constructor(uint8 decimals_, string memory description_, int256 initialAnswer) {
        decimals = decimals_;
        description = description_;
        owner = msg.sender;
        _set(initialAnswer);
    }

    function setAnswer(int256 answer) external {
        require(msg.sender == owner, "feed: not owner");
        _set(answer);
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (_round, _answer, _updatedAt, _updatedAt, _round);
    }

    function _set(int256 answer) private {
        _answer = answer;
        _updatedAt = block.timestamp;
        _round += 1;
    }
}
