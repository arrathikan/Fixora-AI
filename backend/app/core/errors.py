from http import HTTPStatus

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from app.core.logging import logger
from app.schemas.system import ErrorDetail, ErrorResponse


def error_response(
    request: Request, status: int, code: str, message: str, headers: dict[str, str] | None = None
) -> JSONResponse:
    content = ErrorResponse(
        error=ErrorDetail(code=code, message=message), request_id=request.state.request_id
    )
    return JSONResponse(
        status_code=status,
        content=content.model_dump(mode="json"),
        headers={"Cache-Control": "no-store", **(headers or {})},
    )


def register_exception_handlers(api: FastAPI) -> None:
    @api.exception_handler(HTTPException)
    async def handle_http_error(request: Request, error: HTTPException) -> JSONResponse:
        try:
            status = HTTPStatus(error.status_code)
        except ValueError:
            return error_response(
                request, error.status_code, "HTTP_ERROR", "Request failed", error.headers
            )
        message = status.phrase if status < 500 else "The application could not process the request"
        return error_response(request, status, status.name, message, error.headers)

    @api.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, error: RequestValidationError
    ) -> JSONResponse:
        return error_response(request, 422, "VALIDATION_ERROR", "The request is invalid")

    @api.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, error: Exception) -> JSONResponse:
        logger.error(
            "unexpected_error",
            extra={
                "event_data": {
                    "request_id": str(request.state.request_id),
                    "exception_type": type(error).__name__,
                }
            },
        )
        return error_response(
            request, 500, "INTERNAL_ERROR", "The application could not process the request"
        )
