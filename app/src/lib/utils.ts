import clsx, { type ClassValue } from 'clsx'

/** Tailwind class joiner. */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs)
}
