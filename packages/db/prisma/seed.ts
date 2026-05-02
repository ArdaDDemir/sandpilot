import bcrypt from "bcrypt";
import { prisma } from "../src/index.js";

const seedUser = {
  email: "admin@sandpilot.local",
  name: "Admin",
  password: "sandpilot"
};

async function main() {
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
