import bcrypt from "bcrypt";
import { prisma } from "../src/index.js";

const seedUser = {
  email: process.env.SANDPILOT_SEED_EMAIL ?? "admin@sandpilot.local",
  name: process.env.SANDPILOT_SEED_NAME ?? "Admin",
  password: process.env.SANDPILOT_SEED_PASSWORD ?? "sandpilot"
};

async function main() {
  if (process.env.NODE_ENV === "production" && !process.env.SANDPILOT_SEED_PASSWORD) {
    throw new Error("Set SANDPILOT_SEED_PASSWORD before seeding in production");
  }

  const passwordHash = await bcrypt.hash(seedUser.password, 12);

  await prisma.user.upsert({
    where: {
      email: seedUser.email
    },
    update: {
      name: seedUser.name,
      passwordHash
    },
    create: {
      email: seedUser.email,
      name: seedUser.name,
      passwordHash
    }
  });
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
