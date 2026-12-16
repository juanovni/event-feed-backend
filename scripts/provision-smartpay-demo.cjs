const { Prisma, PrismaClient } = require('@prisma/client');
const { z } = require('zod');

const demoEmail = 'info@thenextticket.com';
const emailAlias = 'bg-2b74821fc4875101ce546e84@smartpay.thenextticket.com';
const inputSchema = z.object({
  bankAccount: z.string().trim().regex(/^\d{8,24}$/),
  beneficiaryName: z.string().trim().min(1).max(120),
  accountType: z.enum(['AHORROS', 'CORRIENTE']),
  beneficiaryEmail: z.email().max(254).optional(),
});

class ProvisionError extends Error {}

async function provision(prisma, account, apply) {
  return prisma.$transaction(async tx => {
    const organizer = await tx.user.findUnique({
      where: { email: demoEmail },
      select: { id: true, role: true },
    });
    if (organizer?.role !== 'publisher') {
      throw new ProvisionError('La tienda demo no existe o no tiene el rol publisher.');
    }
    if (apply) {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${organizer.id} FOR UPDATE`;
    }

    const select = { id: true, organizerId: true, bankAccount: true, emailAlias: true, status: true };
    const [byAlias, byAccount] = await Promise.all([
      tx.smartPayConnection.findUnique({ where: { emailAlias }, select }),
      tx.smartPayConnection.findUnique({ where: { bankAccount: account.bankAccount }, select }),
    ]);
    if (byAlias) {
      if (byAlias.organizerId !== organizer.id || byAlias.bankAccount !== account.bankAccount) {
        throw new ProvisionError('El alias ya está vinculado a otra tienda o a una cuenta distinta.');
      }
      return { action: 'conservada', status: byAlias.status };
    }
    if (byAccount) {
      throw new ProvisionError('La cuenta ya tiene una conexión con otro alias. Se conserva intacta.');
    }
    const active = await tx.smartPayConnection.findFirst({
      where: { organizerId: organizer.id, status: 'ACTIVE' },
      select: { id: true },
    });
    if (active) throw new ProvisionError('La tienda ya tiene otra conexión activa.');

    if (!apply) return { action: 'se crearía', status: 'PENDING' };
    await tx.smartPayConnection.create({
      data: { ...account, organizerId: organizer.id, emailAlias, status: 'PENDING' },
      select: { id: true },
    });
    return { action: 'creada', status: 'PENDING' };
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--apply')) {
    throw new ProvisionError('Uso: node scripts/provision-smartpay-demo.cjs [--apply]');
  }
  const apply = args.includes('--apply');
  const databaseUrl = process.env.DATABASE_URL;
  const target = z.url({ protocol: /^postgres(?:ql)?$/ }).safeParse(databaseUrl);
  if (!target.success) throw new ProvisionError('Configura DATABASE_URL para la base de destino.');
  const input = inputSchema.safeParse({
    bankAccount: process.env.SMARTPAY_DEMO_BANK_ACCOUNT,
    beneficiaryName: process.env.SMARTPAY_DEMO_BENEFICIARY_NAME,
    accountType: process.env.SMARTPAY_DEMO_ACCOUNT_TYPE,
    beneficiaryEmail: process.env.SMARTPAY_DEMO_BENEFICIARY_EMAIL?.trim() || undefined,
  });
  if (!input.success) {
    throw new ProvisionError('Configura SMARTPAY_DEMO_BANK_ACCOUNT, SMARTPAY_DEMO_BENEFICIARY_NAME y SMARTPAY_DEMO_ACCOUNT_TYPE. Si se indica SMARTPAY_DEMO_BENEFICIARY_EMAIL, debe ser válido.');
  }
  const url = new URL(target.data);
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    const result = await provision(prisma, input.data, apply);
    console.log(JSON.stringify({ database: url.host + url.pathname, mode: apply ? 'aplicación' : 'simulación', organizer: demoEmail, alias: emailAlias, ...result }));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  if (error instanceof ProvisionError) {
    console.error(error.message);
  } else if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    console.error('El alias o la cuenta fueron vinculados por otra operación. Vuelve a ejecutar la simulación.');
  } else {
    console.error('No se pudo completar la operación. Revisa la conexión y el esquema de la base de destino.');
  }
  process.exitCode = 1;
});
