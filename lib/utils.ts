/** The class-name join shadcn's components are written against: conditional classes in, one string out, with
 *  later Tailwind classes winning over earlier ones of the same property. */
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
