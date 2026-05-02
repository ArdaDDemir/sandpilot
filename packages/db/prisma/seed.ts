import { prisma } from "../src/index.js";

async function main() {
  await prisma.user.upsert({
    where: {
      email: "admin@sandpilot.local"
    },
    update: {
      name: "Admin"
    },
    create: {
      email: "admin@sandpilot.local",
      name: "Admin"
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
