import { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../../prisma/client";
import { categoryLabel, priorities } from "./support.service";

export const metricsQuery = z.object({
  days: z.enum(["7", "30", "90"]).default("30"),
  channel: z.enum(["all", "WhatsApp", "Assistant"]).default("all"),
  priority: priorities.optional(),
  page: z.coerce.number().int().min(0).max(100000).default(0),
}).strict();

type Category = { category: string; total: number; repeats: number; resolved: number; alerted: number };
type LateCase = { code: string; category: string; channel: string; priority: string; agent: string | null; waitingSeconds: number };
type Report = {
  summary: { total: number; answered: number; resolved: number; average: number | null; median: number | null;
    followup: number | null; p90: number | null; resolution: number | null; reopened: number };
  categories: Category[];
  agents: { name: string; handled: number; replies: number; first: number; median: number | null; followup: number | null; resolved: number;
    pending: number; overdue: number }[];
  live: { pending: number; overdue: number; urgent: number; unassigned: number };
  cases: LateCase[];
};

const pageSize = 5;
const day = 86400000;
const offset = 5 * 3600000; // Ecuador continental, UTC-5.
const label = (category: string) => categoryLabel[category] ?? "Otra consulta";

export async function supportMetrics(filter: z.infer<typeof metricsQuery>, now = new Date()) {
  const start = new Date(Math.floor((+now - offset) / day) * day + offset - (Number(filter.days) - 1) * day);
  const channel = filter.channel === "all" ? Prisma.empty : filter.channel === "WhatsApp"
    ? Prisma.sql`AND c."chatKey" IS NOT NULL` : Prisma.sql`AND c."ownerId" IS NOT NULL`;
  const priority = filter.priority ? Prisma.sql`AND c.priority = ${filter.priority}::"SupportPriority"` : Prisma.empty;

  // One snapshot for all panels. Include older pending cases in the live queue only.
  const [report] = await prisma.$queryRaw<Report[]>`
    WITH scoped AS (
      SELECT c.code, c.category, c.status, c.priority, c."createdAt", c."assigneeId", c."waitingSince",
             c."ownerId", c."chatKey", (c."followUpAt" IS NULL OR c."followUpAt" <= ${now}) AS late
      FROM "SupportCase" c
      WHERE c."createdAt" <= ${now} AND (c."createdAt" >= ${start} OR c.status IN ('OPEN','IN_PROGRESS'))
      ${channel} ${priority}
    ), queue AS (
      SELECT * FROM scoped WHERE status IN ('OPEN','IN_PROGRESS')
    ), cohort AS (
      SELECT *, row_number() OVER (PARTITION BY category,"ownerId","chatKey" ORDER BY "createdAt",code) > 1 AS repeated
      FROM scoped WHERE "createdAt" >= ${start}
    ), actions AS (
      SELECT c.code, e.id, e."actorId" AS actor, e.kind = 'agent' AS reply, e.kind = 'customer' AS customer,
             greatest(0, extract(epoch FROM (e."createdAt" - c."createdAt"))) AS elapsed,
             e.kind = 'resolution' OR (e.kind = 'system' AND e.body = 'Caso resuelto.') AS closed,
             e.kind = 'overdue' OR (e.kind = 'system' AND e.body = 'Se alertó al equipo por falta de respuesta.') AS alerted
      FROM cohort c JOIN "SupportEntry" e ON e."caseCode" = c.code
      WHERE e."createdAt" <= ${now} AND (
        (e.kind = 'agent' AND e."actorId" IS NOT NULL AND
          ((c."chatKey" IS NULL AND e.delivery IS NULL) OR (c."chatKey" IS NOT NULL AND e.delivery = 'accepted')))
        OR e.kind IN ('customer','system','resolution','overdue'))
    ), turns AS (
      -- Group consecutive customer messages up to the next valid reply.
      SELECT *, count(*) FILTER (WHERE reply) OVER (
        PARTITION BY code ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ) AS previous_replies
      FROM actions WHERE customer OR reply
    ), followups AS (
      SELECT max(actor) FILTER (WHERE reply) AS actor,
        greatest(0, max(elapsed) FILTER (WHERE reply) - min(elapsed) FILTER (WHERE customer)) AS seconds
      FROM turns WHERE previous_replies > 0 GROUP BY code, previous_replies
      HAVING bool_or(reply) AND bool_or(customer)
    ), followup_times AS (
      SELECT actor, percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds) AS median
      FROM followups GROUP BY actor
    ), history AS (
      SELECT code, (array_agg(actor ORDER BY elapsed,id) FILTER (WHERE reply))[1] AS first_agent,
          min(elapsed) FILTER (WHERE reply) AS response,
          (array_agg(actor ORDER BY id DESC) FILTER (WHERE closed))[1] AS closer,
          max(elapsed) FILTER (WHERE closed) AS resolution,
          count(*) FILTER (WHERE closed) AS closes, bool_or(alerted) AS alerted
      FROM actions GROUP BY code
    ), facts AS (
      SELECT c.*, h.first_agent, h.response, h.alerted, h.closes,
          CASE WHEN c.status = 'RESOLVED' THEN h.closer END AS closer,
          CASE WHEN c.status = 'RESOLVED' THEN h.resolution END AS resolution
      FROM cohort c LEFT JOIN history h USING (code)
    ), answered AS (
      SELECT actor, count(DISTINCT code) AS handled, count(*) AS replies FROM actions WHERE reply GROUP BY actor
    ), firsts AS (
      SELECT first_agent AS actor, count(*) AS first,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY response) AS median
      FROM facts WHERE first_agent IS NOT NULL GROUP BY first_agent
    ), closures AS (
      SELECT closer AS actor, count(*) AS resolved FROM facts WHERE closer IS NOT NULL GROUP BY closer
    ), workload AS (
      SELECT "assigneeId" AS actor, count(*) AS pending, count(*) FILTER (WHERE late) AS overdue
      FROM queue WHERE "assigneeId" IS NOT NULL GROUP BY "assigneeId"
    ), agents AS (
      SELECT u.username AS name, coalesce(a.handled,0) AS handled, coalesce(a.replies,0) AS replies,
             coalesce(f.first,0) AS first, f.median, ft.median AS followup, coalesce(r.resolved,0) AS resolved,
             coalesce(w.pending,0) AS pending, coalesce(w.overdue,0) AS overdue
      FROM "User" u LEFT JOIN answered a ON a.actor = u.id LEFT JOIN firsts f ON f.actor = u.id
        LEFT JOIN closures r ON r.actor = u.id LEFT JOIN workload w ON w.actor = u.id
      LEFT JOIN followup_times ft ON ft.actor = u.id
      WHERE u.role = 'admin' OR a.actor IS NOT NULL OR r.actor IS NOT NULL OR w.actor IS NOT NULL
    ), topics AS (
      SELECT category, count(*) AS total, count(*) FILTER (WHERE repeated) AS repeats,
        count(*) FILTER (WHERE status = 'RESOLVED') AS resolved,
        count(*) FILTER (WHERE alerted) AS alerted FROM facts GROUP BY category
    ), late_cases AS (
      SELECT q.code, q.category, q.priority, u.username AS agent,
        CASE WHEN q."chatKey" IS NULL THEN 'Assistant' ELSE 'WhatsApp' END AS channel,
        greatest(0, extract(epoch FROM (${now}::timestamp - q."waitingSince"))) AS "waitingSeconds"
      FROM queue q LEFT JOIN "User" u ON u.id = q."assigneeId" WHERE q.late
      ORDER BY q.priority DESC, q."waitingSince", q.code LIMIT ${pageSize} OFFSET ${filter.page * pageSize}
    )
    SELECT (SELECT json_build_object('total', count(*), 'answered', count(response),
              'resolved', count(*) FILTER (WHERE status = 'RESOLVED'),
              'reopened', count(*) FILTER (WHERE closes > 1 OR (closes > 0 AND status <> 'RESOLVED')),
              'followup', (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds) FROM followups),
              'average', avg(response), 'median', percentile_cont(0.5) WITHIN GROUP (ORDER BY response),
              'p90', percentile_cont(0.9) WITHIN GROUP (ORDER BY response),
              'resolution', percentile_cont(0.5) WITHIN GROUP (ORDER BY resolution)) FROM facts) AS summary,
           (SELECT json_build_object('pending', count(*), 'overdue', count(*) FILTER (WHERE late),
              'urgent', count(*) FILTER (WHERE late AND priority = 'URGENT'),
              'unassigned', count(*) FILTER (WHERE late AND "assigneeId" IS NULL)) FROM queue) AS live,
           coalesce((SELECT json_agg(topics ORDER BY total DESC, category) FROM topics), '[]') AS categories,
           coalesce((SELECT json_agg(agents ORDER BY overdue DESC, handled DESC, name) FROM agents), '[]') AS agents,
           coalesce((SELECT json_agg(late_cases ORDER BY priority DESC, "waitingSeconds" DESC, code) FROM late_cases), '[]') AS cases
  `;
  return {
    ...report, start, now, pageSize,
    categories: report.categories.map(item => ({ ...item, category: label(item.category) })),
    cases: report.cases.map(item => ({ ...item, category: label(item.category) })),
  };
}
