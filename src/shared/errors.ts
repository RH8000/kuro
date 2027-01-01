import type { ErrorCode } from './ipc'

/** An error with a message that is ready to be shown to the person using the app. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options)
    this.name = 'AppError'
  }
}

export function isAbort(error: unknown): boolean {
  return (
    (error instanceof AppError && error.code === 'cancelled') ||
    (error instanceof Error && (error.name === 'AbortError' || error.message === 'net::ERR_ABORTED'))
  )
}

const FILE_ERRORS: Record<string, string> = {
  ENOSPC: 'The drive is full.',
  EACCES: 'Windows did not let Kuro use that file or folder.',
  EPERM: 'Windows did not let Kuro use that file or folder.',
  EBUSY: 'Another app is using that file.',
  ENOENT: 'A file or folder could not be found.',
  EROFS: 'That drive cannot be written to.'
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error
  if (isAbort(error)) return new AppError('cancelled', 'Cancelled.')
  const file = FILE_ERRORS[(error as { code?: string } | null)?.code ?? '']
  if (file) return new AppError('unavailable', file, { cause: error })
  return new AppError('unknown', error instanceof Error ? error.message : String(error), { cause: error })
}
