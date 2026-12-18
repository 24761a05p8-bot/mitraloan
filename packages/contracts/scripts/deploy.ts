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

  // Register default seeded accounts matching scripts/seed-demo.ts:
  // #0 Borrower (retains deployer admin fallback), #1 Lender, #2 Admin, #3 Auditor
  const roleAssignments: Array<{ index: number; role: number; label: string }> = [
    { index: 0, role: 1, label: "BORROWER" },
    { index: 1, role: 2, label: "LENDER" },
    { index: 2, role: 3, label: "ADMIN" },
    { index: 3, role: 4, label: "AUDITOR" },
  ];

  for (const item of roleAssignments) {
    const signer = signers[item.index];
    if (signer) {
      const registerFn = registry.getFunction("registerParticipant");
      await (await registerFn(signer.address, item.role)).wait();
      console.log(`Registered #${item.index} (${signer.address}) as ${item.label}`);
    }
  }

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
