// Which WDK wallet packages are compiled into the wallet's worklet. One: the
// plain EVM wallet, on Arc testnet, where USDC is the gas token, so the wallet pays its own gas.
module.exports = { networks: { ethereum: { package: '@tetherto/wdk-wallet-evm' } } };
