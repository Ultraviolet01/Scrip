// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Allowance} from "../src/Allowance.sol";

/// Runs against a local copy of BNB mainnet with the real USDC and USDT. Sends nothing to the network.
contract ForkTest is Test {
    IERC20 constant USDC = IERC20(0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d);
    IERC20 constant USDT = IERC20(0x55d398326f99059fF775485246999027B3197955);

    function test_realTokens() public {
        vm.createSelectFork("bnb");
        assertEq(block.chainid, 56);
        address owner = makeAddr("owner");
        address agent = makeAddr("agent");
        Allowance a = new Allowance(owner, agent);
        IERC20[2] memory tokens = [USDC, USDT];
        for (uint256 i = 0; i < 2; i++) {
            deal(address(tokens[i]), address(a), 500e18);
            vm.prank(owner);
            a.setLimit(tokens[i], 100e18, 7 days, 0);
            vm.prank(agent);
            a.draw(tokens[i], 100e18);
            assertEq(tokens[i].balanceOf(agent), 100e18);
            vm.prank(agent);
            vm.expectRevert(abi.encodeWithSelector(Allowance.OverLimit.selector, 1, 0));
            a.draw(tokens[i], 1);
            vm.prank(owner);
            a.withdraw(tokens[i], owner, 400e18);
            assertEq(tokens[i].balanceOf(owner), 400e18);
        }
    }
}
