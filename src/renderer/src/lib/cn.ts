import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** Joins class names; later utilities win over earlier ones that set the same thing. */
export const cn = (...values: ClassValue[]): string => twMerge(clsx(values))
