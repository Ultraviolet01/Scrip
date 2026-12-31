// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Allowance} from "../src/Allowance.sol";

contract Token is ERC20("Test Dollar", "TUSD") {
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// Calls back into the contract while being transferred.
contract ReentrantToken is Token {
    Allowance public target;
    bool public reentryWorked;

    function arm(Allowance t) external {
        target = t;
    }

    function drawAsAgent(uint256 amount) external {
        target.draw(IERC20(this), amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (address(target) != address(0) && from == address(target)) {
            try target.draw(IERC20(this), 1) {
                reentryWorked = true;
            } catch {}
        }
    }
}

contract AllowanceTest is Test {
    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    address stranger = makeAddr("stranger");
    Token token;
    Allowance a;

    function setUp() public {
        vm.warp(1_800_000_000);
        token = new Token();
        a = new Allowance(owner, agent);
        token.mint(address(a), 10_000e18);
        vm.prank(owner);
        a.setLimit(token, 1_000e18, 1 days, 0);
    }

    function _draw(uint256 amount) internal {
        vm.prank(agent);
        a.draw(token, amount);
    }

    function _over(uint256 asked, uint256 left) internal {
        vm.expectRevert(abi.encodeWithSelector(Allowance.OverLimit.selector, asked, left));
        _draw(asked);
    }

    function test_agentDrawsToItselfUpToTheLimit() public {
        _draw(600e18);
        assertEq(token.balanceOf(agent), 600e18);
        assertEq(a.available(token), 400e18);
        _over(400e18 + 1, 400e18);
        _draw(400e18);
        assertEq(a.available(token), 0);
        _over(1, 0);
    }

    function test_limitRollsInsteadOfResetting() public {
        uint256 start = block.timestamp;
        _draw(600e18);
        vm.warp(start + 23 hours);
        _draw(400e18);
        vm.warp(start + 1 days - 1);
        _over(1, 0);
        vm.warp(start + 1 days); // only the first draw has aged out
        assertEq(a.available(token), 600e18);
        _over(600e18 + 1, 600e18);
        _draw(600e18);
    }

    function test_onlyTheAgentDraws() public {
        for (uint256 i = 0; i < 2; i++) {
            vm.prank(i == 0 ? owner : stranger);
            vm.expectRevert(Allowance.NotAgent.selector);
            a.draw(token, 1);
        }
    }

    function test_agentAndStrangersCannotUseOwnerFunctions() public {
        address[2] memory callers = [agent, stranger];
        for (uint256 i = 0; i < callers.length; i++) {
            bytes memory refused = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, callers[i]);
            vm.startPrank(callers[i]);
            vm.expectRevert(refused);
            a.setLimit(token, type(uint192).max, 1 days, 0);
            vm.expectRevert(refused);
            a.setAgent(stranger);
            vm.expectRevert(refused);
            a.setPaused(true);
            vm.expectRevert(refused);
            a.withdraw(token, callers[i], 1);
            vm.expectRevert(refused);
            a.transferOwnership(callers[i]);
            vm.expectRevert(refused);
            a.acceptOwnership();
            vm.stopPrank();
        }
    }

    function test_pauseStopsDrawsButNotTheOwner() public {
        vm.prank(owner);
        a.setPaused(true);
        assertEq(a.available(token), 0);
        vm.expectRevert(Allowance.IsPaused.selector);
        _draw(1);
        vm.prank(owner);
        a.withdraw(token, owner, 10_000e18);
        assertEq(token.balanceOf(owner), 10_000e18);
    }

    function test_unpausingDoesNotGiveAFreshLimit() public {
        _draw(1_000e18);
        vm.startPrank(owner);
        a.setPaused(true);
        a.setPaused(false);
        vm.stopPrank();
        _over(1, 0);
    }

    function test_changingLimitOrAgentKeepsEarlierDraws() public {
        _draw(1_000e18);
        address next = makeAddr("next");
        vm.startPrank(owner);
        a.setLimit(token, 1_200e18, 1 days, 0);
        a.setAgent(next);
        vm.stopPrank();
        assertEq(a.available(token), 200e18);
        vm.expectRevert(Allowance.NotAgent.selector);
        _draw(1);
        vm.prank(next);
        a.draw(token, 200e18);
    }

    function test_wideningTheWindowCountsOldDrawsAgain() public {
        _draw(1_000e18);
        vm.warp(block.timestamp + 2 days);
        assertEq(a.available(token), 1_000e18);
        vm.prank(owner);
        a.setLimit(token, 1_000e18, 7 days, 0);
        assertEq(a.available(token), 0);
    }

    function test_loweringTheLimitBelowWhatWasDrawn() public {
        _draw(800e18);
        vm.prank(owner);
        a.setLimit(token, 500e18, 1 days, 0);
        assertEq(a.available(token), 0);
        _over(1, 0);
    }

    function test_limitExpires() public {
        uint32 until = uint32(block.timestamp + 90 days);
        vm.prank(owner);
        a.setLimit(token, 1_000e18, 1 days, until);
        vm.warp(until - 1);
        _draw(1);
        vm.warp(until);
        assertEq(a.available(token), 0);
        vm.expectRevert(Allowance.LimitExpired.selector);
        _draw(1);
    }

    function test_removingTheAgentStopsDraws() public {
        vm.prank(owner);
        a.setAgent(address(0));
        assertEq(a.available(token), 0);
        vm.expectRevert(Allowance.NotAgent.selector);
        _draw(1);
    }

    function test_tokensHaveSeparateLimits() public {
        Token other = new Token();
        other.mint(address(a), 100e18);
        assertEq(a.available(other), 0);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(Allowance.OverLimit.selector, 1, 0));
        a.draw(other, 1);
        _draw(1_000e18);
        vm.prank(owner);
        a.setLimit(other, 50e18, 1 days, 0);
        assertEq(a.available(other), 50e18);
    }

    function test_drawsPerWindowAreBounded() public {
        for (uint256 i = 0; i < a.MAX_DRAWS(); i++) {
            _draw(1);
        }
        assertEq(a.available(token), 0);
        vm.expectRevert(Allowance.TooManyDraws.selector);
        _draw(1);
        vm.prank(owner); // a flood of tiny draws cannot lock the owner out
        a.withdraw(token, owner, 1);
        vm.warp(block.timestamp + 1 days);
        _draw(1_000e18);
    }

    function test_availableIsNeverMoreThanTheBalance() public {
        vm.prank(owner);
        a.withdraw(token, owner, 9_900e18);
        assertEq(a.available(token), 100e18);
        vm.expectRevert();
        _draw(101e18);
        _draw(100e18); // the failed draw used up nothing
    }

    function test_badSettingsAreRefused() public {
        uint32 min = a.MIN_WINDOW();
        uint32 max = a.MAX_WINDOW();
        vm.startPrank(owner);
        vm.expectRevert(Allowance.BadWindow.selector);
        a.setLimit(token, 1, min - 1, 0);
        vm.expectRevert(Allowance.BadWindow.selector);
        a.setLimit(token, 1, max + 1, 0);
        vm.expectRevert(Allowance.BadExpiry.selector);
        a.setLimit(token, 1, 1 days, uint32(block.timestamp));
        vm.expectRevert(Allowance.AgentIsOwner.selector);
        a.setAgent(owner);
        vm.expectRevert(Allowance.CannotRenounce.selector);
        a.renounceOwnership();
        vm.stopPrank();
        vm.expectRevert(Allowance.AgentIsOwner.selector);
        new Allowance(owner, owner);
        vm.expectRevert(Allowance.ZeroAmount.selector);
        _draw(0);
    }

    function test_ownershipMovesInTwoSteps() public {
        address next = makeAddr("newOwner");
        vm.prank(owner);
        a.transferOwnership(next);
        assertEq(a.owner(), owner);
        vm.prank(next);
        a.acceptOwnership();
        assertEq(a.owner(), next);
    }

    function test_aTokenThatCallsBackCannotBeatTheLimit() public {
        ReentrantToken evil = new ReentrantToken();
        vm.startPrank(owner);
        a.setAgent(address(evil)); // the worst case: the token is also the agent
        a.setLimit(evil, 100e18, 1 days, 0);
        vm.stopPrank();
        evil.mint(address(a), 1_000e18);
        evil.arm(a);
        evil.drawAsAgent(100e18);
        assertFalse(evil.reentryWorked());
        assertEq(evil.balanceOf(address(evil)), 100e18);
    }

    function test_bnbIsNotAccepted() public {
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(a).call{value: 1 ether}("");
        assertFalse(ok);
    }

    function testFuzz_oneDrawNeverExceedsTheLimit(uint192 cap, uint256 amount, uint32 window) public {
        window = uint32(bound(window, a.MIN_WINDOW(), a.MAX_WINDOW()));
        vm.prank(owner);
        a.setLimit(token, cap, window, 0);
        token.mint(address(a), type(uint192).max);
        vm.prank(agent);
        try a.draw(token, amount) {
            assertLe(amount, cap);
            assertGt(amount, 0);
        } catch {
            assertTrue(amount == 0 || amount > cap);
        }
    }
}

/// Random draws and waiting. Keeps its own full record to compare the contract against.
contract Handler is Test {
    Allowance a;
    Token token;
    address agent;
    uint256[] public amounts;
    uint256[] public times;

    constructor(Allowance a_, Token token_, address agent_) {
        (a, token, agent) = (a_, token_, agent_);
    }

    function draw(uint256 amount, bool greedy) external {
        uint256 left = a.available(token);
        if (left == 0) return;
        amount = greedy ? left : bound(amount, 1, left);
        vm.prank(agent);
        a.draw(token, amount); // `available` must never promise more than `draw` gives
        amounts.push(amount);
        times.push(block.timestamp);
    }

    function drawTooMuch(uint256 extra) external {
        uint256 left = a.available(token);
        extra = bound(extra, 1, 1e30);
        vm.prank(agent);
        (bool ok,) = address(a).call(abi.encodeCall(Allowance.draw, (token, left + extra)));
        assertFalse(ok, "drew more than available");
    }

    function wait_(uint256 seconds_) external {
        vm.warp(block.timestamp + bound(seconds_, 1, 30 hours));
    }

    function count() external view returns (uint256) {
        return times.length;
    }
}

contract AllowanceInvariant is Test {
    uint192 constant CAP = 1_000e18;
    uint32 constant WINDOW = 1 days;
    Allowance a;
    Token token;
    Handler handler;
    address agent = makeAddr("agent");

    function setUp() public {
        vm.warp(1_800_000_000);
        token = new Token();
        a = new Allowance(address(this), agent);
        a.setLimit(token, CAP, WINDOW, 0);
        token.mint(address(a), 1e30);
        handler = new Handler(a, token, agent);
        targetContract(address(handler));
    }

    /// Looks at the window ending at every draw ever made, so no span of a day can hide an excess.
    function invariant_neverMoreThanTheLimitInAnyWindow() public view {
        uint256 n = handler.count();
        uint256 total;
        for (uint256 end = 0; end < n; end++) {
            uint256 sum;
            for (uint256 i = end + 1; i > 0 && handler.times(i - 1) + WINDOW > handler.times(end); i--) {
                sum += handler.amounts(i - 1);
            }
            assertLe(sum, CAP);
            total += handler.amounts(end);
        }
        assertEq(token.balanceOf(agent), total);
        assertEq(token.balanceOf(address(a)), 1e30 - total);
    }
}
