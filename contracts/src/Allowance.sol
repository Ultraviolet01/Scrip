// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title Scrip Allowance
/// @notice Holds a company's money and lets its agent draw a limited amount of it over time.
///
/// The agent pays people privately from its own balance, so this contract cannot check who is paid:
/// that would make it public. What it does instead is bound the loss. Whoever holds the agent's key can
/// take at most the limit in any window, and only until the owner stops it or the limit expires.
///
/// The code cannot be changed after deployment. Only the owner can change the limit or withdraw.
/// The contract does not hold BNB, and supports plain ERC-20 tokens only, not ones that take a fee on transfer.
contract Allowance is Ownable2Step {
    using SafeERC20 for IERC20;

    struct Limit {
        /// The most the agent can draw in any `window` seconds. Zero: nothing.
        uint192 cap;
        uint32 window;
        /// The agent can draw nothing from this time on. Zero: no end.
        uint32 until;
    }

    struct Draw {
        uint192 amount;
        uint64 at;
    }

    uint32 public constant MIN_WINDOW = 1 hours;
    uint32 public constant MAX_WINDOW = 31 days;
    /// The most draws of one token in a window. Keeps the cost of checking the limit bounded.
    uint256 public constant MAX_DRAWS = 32;

    address public agent;
    bool public paused;
    mapping(IERC20 token => Limit) public limits;
    mapping(IERC20 token => Draw[]) private _draws;

    event AgentChanged(address indexed agent);
    event Paused(bool paused);
    event LimitChanged(IERC20 indexed token, uint192 cap, uint32 window, uint32 until);
    event Drawn(IERC20 indexed token, address indexed agent, uint256 amount);
    event Withdrawn(IERC20 indexed token, address indexed to, uint256 amount);

    error NotAgent();
    error AgentIsOwner();
    error IsPaused();
    error ZeroAmount();
    error LimitExpired();
    error OverLimit(uint256 asked, uint256 left);
    error TooManyDraws();
    error BadWindow();
    error BadExpiry();
    error CannotRenounce();

    constructor(address owner_, address agent_) Ownable(owner_) {
        _setAgent(agent_);
    }

    // ---------------------------------------------------------------- agent

    /// @notice Sends `amount` of `token` to the agent, if the limit allows it.
    function draw(IERC20 token, uint256 amount) external {
        if (msg.sender != agent) revert NotAgent();
        if (paused) revert IsPaused();
        if (amount == 0) revert ZeroAmount();
        Limit memory limit = limits[token];
        if (_expired(limit)) revert LimitExpired();
        (uint256 drawn, uint256 count) = _recent(token, limit.window);
        uint256 left = limit.cap > drawn ? limit.cap - drawn : 0;
        if (amount > left) revert OverLimit(amount, left);
        if (count >= MAX_DRAWS) revert TooManyDraws();

        // `amount` fits: it is at most `cap`, a uint192.
        // forge-lint: disable-next-line(unsafe-typecast)
        _draws[token].push(Draw({amount: uint192(amount), at: uint64(block.timestamp)}));
        emit Drawn(token, msg.sender, amount);
        token.safeTransfer(msg.sender, amount);
    }

    /// @notice What the agent could draw right now.
    function available(IERC20 token) external view returns (uint256) {
        Limit memory limit = limits[token];
        if (paused || agent == address(0) || _expired(limit)) return 0;
        (uint256 drawn, uint256 count) = _recent(token, limit.window);
        if (count >= MAX_DRAWS || drawn >= limit.cap) return 0;
        uint256 left = limit.cap - drawn;
        uint256 balance = token.balanceOf(address(this));
        return left < balance ? left : balance;
    }

    // ---------------------------------------------------------------- owner

    /// @notice Sets how much of `token` the agent can draw in any `window` seconds, until `until` (0: no end).
    /// Earlier draws still count, so changing the limit never hands out a fresh one.
    function setLimit(IERC20 token, uint192 cap, uint32 window, uint32 until) external onlyOwner {
        if (window < MIN_WINDOW || window > MAX_WINDOW) revert BadWindow();
        if (until != 0 && until <= block.timestamp) revert BadExpiry();
        limits[token] = Limit({cap: cap, window: window, until: until});
        emit LimitChanged(token, cap, window, until);
    }

    /// @notice Replaces the agent's key. The zero address removes the agent.
    function setAgent(address agent_) external onlyOwner {
        _setAgent(agent_);
    }

    /// @notice Stops or restarts every draw. The owner can still withdraw while stopped.
    function setPaused(bool paused_) external onlyOwner {
        paused = paused_;
        emit Paused(paused_);
    }

    /// @notice Takes money back out. Works at any time, limit or not.
    function withdraw(IERC20 token, address to, uint256 amount) external onlyOwner {
        emit Withdrawn(token, to, amount);
        token.safeTransfer(to, amount);
    }

    /// @notice Refused: without an owner the money would be stuck.
    function renounceOwnership() public pure override {
        revert CannotRenounce();
    }

    // ------------------------------------------------------------- internal

    function _setAgent(address agent_) private {
        if (agent_ == owner()) revert AgentIsOwner();
        agent = agent_;
        emit AgentChanged(agent_);
    }

    function _expired(Limit memory limit) private view returns (bool) {
        return limit.until != 0 && block.timestamp >= limit.until;
    }

    /// Sums the draws of the last `window` seconds, newest first, and stops at MAX_DRAWS.
    function _recent(IERC20 token, uint256 window) private view returns (uint256 drawn, uint256 count) {
        Draw[] storage draws = _draws[token];
        for (uint256 i = draws.length; i > 0 && count < MAX_DRAWS; i--) {
            Draw memory d = draws[i - 1];
            if (d.at + window <= block.timestamp) break;
            drawn += d.amount;
            count++;
        }
    }
}
