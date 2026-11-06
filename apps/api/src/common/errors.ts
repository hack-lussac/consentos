/**
 * Application errors. Only AppError subclasses are allowed to put text in client responses;
 * everything else becomes a generic 500 so internal details never leak.
 * Wire format: RFC 9457 application/problem+json.
 */
export interface FieldError {
  path: string;
  message: string;
}

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    /** Safe, user-facing message. Must not contain internal details or personal data. */
    public readonly publicMessage: string,
    public readonly fieldErrors?: readonly FieldError[],
  ) {
    super(publicMessage);
    this.name = new.target.name;
  }
}

export class BadRequestError extends AppError {
  constructor(message = "The request is invalid.", fieldErrors?: readonly FieldError[]) {
    super(400, "bad_request", message, fieldErrors);
  }
}
export class ValidationError extends AppError {
  constructor(fieldErrors: readonly FieldError[]) {
    super(400, "validation_failed", "One or more fields are invalid.", fieldErrors);
  }
}
export class UnauthorizedError extends AppError {
  constructor(message = "Authentication is required.") {
    super(401, "unauthorized", message);
  }
}
export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action.") {
    super(403, "forbidden", message);
  }
}
/** Also used for cross-tenant access, so resource existence is not disclosed. */
export class NotFoundError extends AppError {
  constructor(message = "The requested resource was not found.") {
    super(404, "not_found", message);
  }
}
export class ConflictError extends AppError {
  constructor(message = "The request conflicts with the current state.") {
    super(409, "conflict", message);
  }
}
export class PayloadTooLargeError extends AppError {
  constructor() {
    super(413, "payload_too_large", "The request body is too large.");
  }
}
export class UnsupportedMediaTypeError extends AppError {
  constructor() {
    super(415, "unsupported_media_type", "Content-Type must be application/json.");
  }
}
export class RateLimitedError extends AppError {
  constructor(public readonly retryAfterSeconds: number) {
    super(429, "rate_limited", "Too many requests. Please try again later.");
  }
}

const TITLES: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

export interface ProblemDocument {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: string;
  errors?: readonly FieldError[];
}

export function toProblem(err: AppError, requestId: string): ProblemDocument {
  return {
    type: `https://docs.consentos.io/errors/${err.code}`,
    title: TITLES[err.status] ?? "Error",
    status: err.status,
    detail: err.publicMessage,
    instance: requestId,
    code: err.code,
    ...(err.fieldErrors?.length ? { errors: err.fieldErrors } : {}),
  };
}

export const INTERNAL_ERROR = new AppError(500, "internal_error", "An unexpected error occurred.");
