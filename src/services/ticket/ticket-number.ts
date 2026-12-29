export function generateTicketNumber(id: string, title?: string, createdAt?: Date) {
  const shortId = id.split("-")[0].toUpperCase();
  const titlePart =
    title?.replace(/\s+/g, "").toUpperCase().slice(0, 10) || "EVENTO";
  const year = createdAt ? new Date(createdAt).getFullYear() : new Date().getFullYear();
  return `TCK-${shortId}-${titlePart}-${year}`;
}

