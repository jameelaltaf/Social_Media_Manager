import { z } from "zod";
import { db } from "../../db/pool.js";

export const brandSchema = z.object({
  name: z.string().default("Firas Digital"),
  page: z.string().default("Dental & Aesthetics Growth"),
  tagline: z.string().default("We Grow Dental Practices. You Create Smiles."),
  handle: z.string().default("@firasdigital_dental"),
  colors: z
    .object({
      background: z.string().default("#0A1622"),
      surface: z.string().default("#12263A"),
      primary: z.string().default("#2FD3C4"),
      accent: z.string().default("#F4F1EA"),
      text: z.string().default("#FFFFFF"),
      muted: z.string().default("#9FB3C8"),
    })
    .prefault({}),
  logoMediaId: z.string().uuid().nullish(),
  /** true until the official Firas Digital assets are supplied and entered in Settings. */
  provisional: z.boolean().default(true),
  voice: z
    .string()
    .default(
      "Professional, engaging, educational and conversion-focused. Speaks to clinic owners as a specialist growth partner. No hype, no guaranteed results.",
    ),
});
export type Brand = z.infer<typeof brandSchema>;

export async function getBrand(): Promise<Brand> {
  const r = await db().query(`select value from settings where key='brand'`);
  return brandSchema.parse(r.rows[0]?.value ?? {});
}
