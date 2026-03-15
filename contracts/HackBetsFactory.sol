// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {HackBetsMarket} from "./HackBetsMarket.sol";

/// @title HackBetsFactory - Deploys HackBetsMarket instances
/// @notice Hackathon organizers call createMarket() to spin up a new prediction market.
contract HackBetsFactory {
    // ── State ──────────────────────────────────────────────────────────
    address[] public markets;

    struct MarketInfo {
        address market;
        address organizer;
        string hackathonName;
        uint256 betAmount;
        uint256 deadline;
        uint256 createdAt;
    }

    mapping(address => MarketInfo) public marketInfo;
    mapping(address => address[]) public organizerMarkets;

    // ── Events ─────────────────────────────────────────────────────────
    event MarketCreated(
        uint256 indexed marketId,
        address indexed market,
        address indexed organizer,
        string hackathonName,
        uint256 betAmount,
        uint256 deadline
    );

    // ── Core ───────────────────────────────────────────────────────────

    /// @notice Create a new hackathon prediction market.
    /// @param _name Name of the hackathon
    /// @param _projectNames Array of competing project names
    /// @param _betAmount Fixed bet amount in wei
    /// @param _deadline Unix timestamp after which betting closes
    /// @return market The deployed HackBetsMarket address
    function createMarket(
        string calldata _name,
        string[] calldata _projectNames,
        uint256 _betAmount,
        uint256 _deadline
    ) external returns (address market) {
        require(_projectNames.length >= 2, "Need at least 2 projects");
        require(_projectNames.length <= 255, "Max 255 projects");
        require(_betAmount > 0, "Bet amount must be > 0");
        require(_deadline > block.timestamp, "Deadline must be in the future");

        HackBetsMarket m = new HackBetsMarket(
            msg.sender,
            _name,
            _projectNames,
            _betAmount,
            _deadline
        );

        market = address(m);
        markets.push(market);
        organizerMarkets[msg.sender].push(market);

        marketInfo[market] = MarketInfo({
            market: market,
            organizer: msg.sender,
            hackathonName: _name,
            betAmount: _betAmount,
            deadline: _deadline,
            createdAt: block.timestamp
        });

        emit MarketCreated(
            markets.length - 1,
            market,
            msg.sender,
            _name,
            _betAmount,
            _deadline
        );
    }

    // ── Views ──────────────────────────────────────────────────────────

    function getMarketCount() external view returns (uint256) {
        return markets.length;
    }

    function getAllMarkets() external view returns (address[] memory) {
        return markets;
    }

    function getOrganizerMarkets(
        address organizer
    ) external view returns (address[] memory) {
        return organizerMarkets[organizer];
    }
}
