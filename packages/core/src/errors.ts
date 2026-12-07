export class DomainError extends Error {
  constructor(
    message: string,
    readonly code: "FORBIDDEN" | "NOT_FOUND" | "INVALID" | "CONFLICT",
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export const forbidden = (message = "You do not have permission to do that.") => new DomainError(message, "FORBIDDEN");
export const notFound = (message = "Not found.") => new DomainError(message, "NOT_FOUND");
export const invalid = (message: string) => new DomainError(message, "INVALID");
export const conflict = (message: string) => new DomainError(message, "CONFLICT");
