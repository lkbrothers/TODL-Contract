// scripts/deployContract.js
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const hre = require("hardhat");
const { ethers } = hre;

// zkSync/Abstract 전용
const { Deployer } = require("@matterlabs/hardhat-zksync");
const { Wallet: ZkWallet } = require("zksync-ethers");

const fs = require('fs');
const path = require('path');

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function waitIfNeeded() {
    if (hre.network.name === 'development') {
        console.log("⏳ 다음 tx를 위해 1초 대기...");
        await sleep(1000);
    }
}

async function main() {
    console.log("🚀 TODL 컨트랙트 배포를 시작합니다... (OWNER_KEY 사용)");

    const isZk = !!hre.network.config.zksync; // abstractTestnet/abstractMainnet 등
    const ownerKey = process.env.OWNER_KEY;
    if (!ownerKey) throw new Error("❌ .env 파일에 OWNER_KEY를 설정해야 합니다.");

    const admin = process.env.ADMIN_ADDRESS;
    const carrier = process.env.CARRIER_ADDRESS;
    const donateAddr = process.env.DONATE_ADDRESS;
    const corporateAddr = process.env.CORPORATE_ADDRESS;
    const operationAddr = process.env.OPERATION_ADDRESS;

    if (!admin || !carrier || !donateAddr || !corporateAddr || !operationAddr) {
        throw new Error("❌ .env 파일에 ADMIN_ADDRESS, CARRIER_ADDRESS, DONATE_ADDRESS, CORPORATE_ADDRESS, OPERATION_ADDRESS를 모두 설정해야 합니다.");
    }

    // ───────────────────────────────────────────────
    // 공통 출력
    console.log("🌐 실행 네트워크:", hre.network.name);
    console.log("📋 배포 설정:");
    console.log("  - Admin:", admin);
    console.log("  - Carrier:", carrier);
    console.log("  - Donate Address:", donateAddr);
    console.log("  - Corporate Address:", corporateAddr);
    console.log("  - Operation Address:", operationAddr);
    console.log("  - zkSync 모드:", isZk ? "예" : "아니오");

    // ───────────────────────────────────────────────
    // 배포 유틸 (EVM/zkSync 분기)
    let ownerWallet;
    let provider;

    // EVM 배포 함수
    const deployEvm = async (name, args = []) => {
        const [signer] = await ethers.getSigners(); // hardhat이 네트워크에 맞게 signer 제공
        // 명시적으로 OWNER_KEY 사용
        const rpc = hre.network.config.url || process.env.PROVIDER_URL || "http://localhost:8545";
        provider = new ethers.JsonRpcProvider(rpc);
        const wallet = new ethers.Wallet(ownerKey, provider);
        ownerWallet = wallet;

        const Factory = await ethers.getContractFactory(name, wallet);
        const contract = await Factory.deploy(...args);
        await contract.waitForDeployment();
        const addr = await contract.getAddress();
        return { contract, addr };
    };

    // zkSync 배포 함수
    const deployZk = async (name, args = []) => {
        // hardhat-zksync가 hre에서 provider/context를 관리합니다.
        const wallet = new ZkWallet(ownerKey);
        const deployer = new Deployer(hre, wallet);
        ownerWallet = wallet;
        provider = wallet.provider;

        const artifact = await deployer.loadArtifact(name);
        const contract = await deployer.deploy(artifact, args);
        const addr = await contract.getAddress();
        return { contract, addr };
    };

    const deploy = isZk ? deployZk : deployEvm;

    try {
        // 1. Token / StableCoin
        let tokenAddr;
        if (hre.network.name === 'StatusNetwork') {
            if (process.env.USE_STABLE_COIN === '1') {
                console.log("\n1️⃣ StableCoin 토큰 배포 중...");
                const { addr } = await deploy("StableCoin");
                tokenAddr = addr;
                console.log("✅ StableCoin 토큰 배포 완료:", tokenAddr);
            } else {
                tokenAddr = "0x1C3Ac2a186c6149Ae7Cb4D716eBbD0766E4f898a";
                console.log("✅ Token 배포절차 skip! Token 토큰 주소:", tokenAddr);
            }
        } else {
            if (process.env.USE_STABLE_COIN === '1') {
                console.log("\n1️⃣ StableCoin 토큰 배포 중...");
                const { addr } = await deploy("StableCoin");
                tokenAddr = addr;
                console.log("✅ StableCoin 토큰 배포 완료:", tokenAddr);
            } else {
                console.log("\n1️⃣ Token 토큰 배포 중...");
                const { addr } = await deploy("SttPermit");
                tokenAddr = addr;
                console.log("✅ Token 토큰 배포 완료:", tokenAddr);
            }
        }
        await waitIfNeeded();

        // 2. Main
        console.log("\n2️⃣ Main 컨트랙트 배포 중...");
        const mainArgs = [[admin, carrier], donateAddr, corporateAddr, operationAddr];
        const { addr: mainAddr, contract: mainContract } = await deploy("Main", mainArgs);
        console.log("✅ Main 컨트랙트 배포 완료:", mainAddr);

        // 검증: StatusNetwork(Blockscout) 또는 zkSync(abstract)에서만 수행
        // StatusNetwork chainId = 0x6300b5ea (1660990954)
        const chainIdHex = await hre.network.provider.send('eth_chainId');
        const isStatusNetwork = chainIdHex === "0x6300b5ea";
        if (isStatusNetwork || isZk) {
            console.log("🛰  Verifying Main...");
            await sleep(10000); // 인덱싱 대기(필요시 조정)
            try {
                await hre.run("verify:verify", {
                    address: mainAddr,
                    constructorArguments: mainArgs,
                    contract: "contracts/Main.sol:Main",
                });
                console.log("✅ Verified (Main):", mainAddr);
            } catch (e) {
                const msg = (e?.message || e?.toString() || "").toLowerCase();
                if (
                    msg.includes("already verified") ||
                    msg.includes("contractalreadyverifiederror") ||
                    msg.includes("already been verified") ||
                    msg.includes("full match")
                ) {
                    console.log("ℹ️ Already verified, skipping:", mainAddr);
                } else {
                    throw e;
                }
            }
        }
        await waitIfNeeded();

        // 3. ItemParts
        console.log("\n3️⃣ ItemParts 컨트랙트 배포 중...");
        const { addr: itemPartsAddr } = await deploy("ItemPartsNFT", [mainAddr]);
        console.log("✅ ItemParts 컨트랙트 배포 완료:", itemPartsAddr);

        if (isStatusNetwork || isZk) {
            console.log("🛰  Verifying ItemPartsNFT...");
            await sleep(10000);
            try {
                await hre.run("verify:verify", {
                    address: itemPartsAddr,
                    constructorArguments: [mainAddr],
                    contract: "contracts/ItemParts.sol:ItemPartsNFT",
                });
                console.log("✅ Verified (ItemPartsNFT):", itemPartsAddr);
            } catch (e) {
                const msg = (e?.message || e?.toString() || "").toLowerCase();
                if (
                    msg.includes("already verified") ||
                    msg.includes("contractalreadyverifiederror") ||
                    msg.includes("already been verified") ||
                    msg.includes("full match")
                ) {
                    console.log("ℹ️ Already verified, skipping:", itemPartsAddr);
                } else {
                    throw e;
                }
            }
        }
        await waitIfNeeded();

        // 4. Agent
        console.log("\n4️⃣ Agent 컨트랙트 배포 중...");
        const { addr: agentAddr } = await deploy("AgentNFT", [mainAddr]);
        console.log("✅ Agent 컨트랙트 배포 완료:", agentAddr);
        await waitIfNeeded();

        // 5. Rng
        console.log("\n5️⃣ Rng 컨트랙트 배포 중...");
        const { addr: rngAddr } = await deploy("Rng", [mainAddr, admin]);
        console.log("✅ Rng 컨트랙트 배포 완료:", rngAddr);
        await waitIfNeeded();

        // 6. RewardPool
        console.log("\n6️⃣ RewardPool 컨트랙트 배포 중...");
        const { addr: rewardPoolAddr } = await deploy("RewardPool", [mainAddr, tokenAddr]);
        console.log("✅ RewardPool 컨트랙트 배포 완료:", rewardPoolAddr);
        await waitIfNeeded();

        // 7. StakePool
        console.log("\n7️⃣ StakePool 컨트랙트 배포 중...");
        const { addr: stakePoolAddr } = await deploy("StakePool", [tokenAddr]);
        console.log("✅ StakePool 컨트랙트 배포 완료:", stakePoolAddr);
        await waitIfNeeded();

        // 8. Reserv
        console.log("\n8️⃣ Reserv 컨트랙트 배포 중...");
        const { addr: reservAddr } = await deploy("Reserv", [tokenAddr]);
        console.log("✅ Reserv 컨트랙트 배포 완료:", reservAddr);
        await waitIfNeeded();

        // 9. Main.setContracts
        console.log("\n9️⃣ Main 컨트랙트에 관리되는 컨트랙트들 설정 중...");
        const managedContracts = [
            itemPartsAddr,
            agentAddr,
            rngAddr,
            rewardPoolAddr,
            stakePoolAddr,
            reservAddr,
            tokenAddr,
        ];

        // EVM과 zk 모두 동일하게 함수 호출 가능 (ABI 동일 가정)
        const mainForCall = isZk ? mainContract : (await ethers.getContractAt("Main", mainAddr, ownerWallet));
        const tx = await mainForCall.setContracts(managedContracts);
        await tx.wait();
        console.log("✅ Main 컨트랙트에 관리되는 컨트랙트들 설정 완료");
        await waitIfNeeded();

        // 결과 저장
        const resolvedProvider = provider || new ethers.JsonRpcProvider(hre.network.config.url);
        const deploymentInfo = {
            network: await resolvedProvider.getNetwork(),
            deployer: isZk ? ownerWallet.address : ownerWallet.address,
            contracts: {
                main: mainAddr,
                token: tokenAddr,
                itemParts: itemPartsAddr,
                agent: agentAddr,
                rng: rngAddr,
                rewardPool: rewardPoolAddr,
                stakePool: stakePoolAddr,
                reserv: reservAddr,
            },
            managedContracts: managedContracts,
            deploymentTime: new Date().toISOString(),
            deploymentBlock: await resolvedProvider.getBlockNumber(),
        };

        console.log("\n💾 배포 정보를 scripts/output/deployment-info.json 파일에 저장합니다...");
        const outputDir = path.join(__dirname, 'output');
        if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
        fs.writeFileSync(path.join(outputDir, 'deployment-info.json'), JSON.stringify(deploymentInfo, null, 2));
        console.log("✅ 배포 정보 저장 완료");

        console.log("\n🎉 모든 컨트랙트 배포가 완료되었습니다!");
        console.log("\n📋 배포된 컨트랙트 주소들:");
        console.log("  - Main:", mainAddr);
        console.log("  - Token Token:", tokenAddr);
        console.log("  - ItemParts:", itemPartsAddr);
        console.log("  - Agent:", agentAddr);
        console.log("  - Rng:", rngAddr);
        console.log("  - RewardPool:", rewardPoolAddr);
        console.log("  - StakePool:", stakePoolAddr);
        console.log("  - Reserv:", reservAddr);

    } catch (error) {
        console.error("❌ 배포 중 오류가 발생했습니다:", error);
        process.exit(1);
    }
}

main()
    .then(() => {
        console.log("\n🎯 배포 스크립트 실행 완료 (OWNER_KEY 사용)");
        process.exit(0);
    })
    .catch((error) => {
        console.error("❌ 배포 스크립트 실행 실패:", error);
        process.exit(1);
    });
