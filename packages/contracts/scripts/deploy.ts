import { ethers } from "hardhat";
import fs from "node:fs";
import path from "node:path";

async function main() {
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  if (!deployer) throw new Error("No Hardhat deployer signer available");

  const Registry = await ethers.getContractFactory("MitraLoanRegistry");
  const registry = await Registry.deploy();
  await registry.waitForDeployment();
  const address = await registry.getAddress();

  // Register default seeded accounts: #0 Borrower, #1 Lender, #2 Admin, #3 Auditor
  if (signers[0]) await (await registry.registerParticipant(signers[0].address, 1)).wait();
  if (signers[1]) await (await registry.registerParticipant(signers[1].address, 2)).wait();
  if (signers[2]) await (await registry.registerParticipant(signers[2].address, 3)).wait();
  if (signers[3]) await (await registry.registerParticipant(signers[3].address, 4)).wait();

  const artifactPath = path.resolve(
    __dirname,
    "../artifacts/contracts/MitraLoanRegistry.sol/MitraLoanRegistry.json"
  );
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));

  const outDir = path.resolve(__dirname, "../deployments");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, "localhost.json");

  fs.writeFileSync(
    outFile,
    JSON.stringify(
      {
        network: "localhost",
        chainId: 31337,
        contractName: "MitraLoanRegistry",
        address,
        abi: artifact.abi,
        deployedAt: new Date().toISOString(),
      },
      null,
      2
    )
  );

  console.log(`MitraLoanRegistry deployed to ${address} -> ${outFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
