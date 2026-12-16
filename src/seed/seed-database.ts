import prisma from "../prisma/client";
import { generateSlug } from "../utils/generateSlug";
import { initialData, seedOrganizerEmail } from "./seed";

async function main() {
  const { users, categories, events } = initialData;

  await prisma.$transaction(async tx => {
    await tx.organizerSettlementPayment.deleteMany();
    await tx.organizerSettlementReview.deleteMany();
    await tx.promoterPayment.deleteMany();
    await tx.promoterCommissionAdjustment.deleteMany();
    await tx.promoterAttribution.deleteMany();
    await tx.eventPromoter.deleteMany();
    await tx.ticketSettlement.deleteMany();
    await tx.smartPayReview.deleteMany();
    await tx.smartPayCheckout.deleteMany();
    await tx.paymentAttempt.deleteMany();
    await tx.ticketItem.deleteMany();
    await tx.ticket.deleteMany();
    await tx.eventTicketType.deleteMany();
    await tx.eventImage.deleteMany();
    await tx.notification.deleteMany();
    await tx.eventAttendance.deleteMany();
    await tx.eventInterest.deleteMany();
    await tx.follow.deleteMany();
    await tx.event.deleteMany();
    // La conexión y su aviso de verificación se referencian entre sí.
    await tx.smartPayConnection.updateMany({
      where: { verificationNoticeId: { not: null } },
      data: { verificationNoticeId: null },
    });
    await tx.smartPayNotice.deleteMany();
    await tx.smartPayMovement.deleteMany();
    await tx.smartPayConnection.deleteMany();
    await tx.user.deleteMany();
    await tx.category.deleteMany();

    await tx.user.createMany({ data: users });
    await tx.category.createMany({ data: categories.map(name => ({ name })) });

    const organizer = await tx.user.findUniqueOrThrow({
      where: { email: seedOrganizerEmail },
      select: { id: true },
    });
    await tx.smartPayConnection.create({
      data: {
        organizerId: organizer.id,
        emailAlias: "bg-2b74821fc4875101ce546e84@smartpay.thenextticket.com",
        bankAccount: "0000000000",
        beneficiaryName: "Tienda Demo TheNextTicket",
        accountType: "AHORROS",
        status: "PENDING",
      },
    });

    const categoriesByName = new Map(
      (await tx.category.findMany()).map(category => [category.name, category.id]),
    );
    for (const { category, eventDate, endDate, ...event } of events) {
      const categoryId = categoriesByName.get(category);
      if (!categoryId) throw new Error(`Categoría del seed inexistente: ${category}`);

      await tx.event.create({
        data: {
          ...event,
          slug: generateSlug(event.title),
          mediaType: "image",
          currency: "USD",
          location: event.venue ? `${event.venue}, ${event.city}` : event.city,
          eventDate: new Date(eventDate),
          endDate: new Date(endDate),
          cost: 0,
          attendees: 0,
          userStatus: "none",
          publicationStatus: "published",
          pastEventArchive: true,
          userId: organizer.id,
          categoryId,
        },
      });
    }
  });

  console.log(`Seed ejecutado correctamente. Eventos creados: ${events.length}.`);
}

if (process.env.NODE_ENV !== "production") {
  void main()
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
