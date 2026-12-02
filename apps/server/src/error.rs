use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;

/// Application error with the public JSON envelope used across the API.
///
/// Some variants are intentionally unused in the phase 0 scaffold; they define
/// the error surface handlers will use in phase 1.
#[allow(dead_code)]
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("not found")]
    NotFound,
    #[error("unauthorized")]
    Unauthorized,
    #[error("invalid request: {0}")]
    BadRequest(String),
    #[error("conflict: {0}")]
    Conflict(String),
    #[error("not implemented")]
    NotImplemented,
    #[error("locked")]
    Locked,
    #[error(transparent)]
    Database(#[from] sqlx::Error),
    #[error(transparent)]
    Internal(#[from] anyhow::Error),
}

impl AppError {
    pub const fn code(&self) -> &'static str {
        match self {
            Self::NotFound => "not_found",
            Self::Unauthorized => "unauthorized",
            Self::BadRequest(_) => "bad_request",
            Self::Conflict(_) => "conflict",
            Self::NotImplemented => "not_implemented",
            Self::Locked => "locked",
            Self::Database(_) | Self::Internal(_) => "internal_error",
        }
    }

    pub const fn status(&self) -> StatusCode {
        match self {
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Unauthorized => StatusCode::UNAUTHORIZED,
            Self::BadRequest(_) => StatusCode::BAD_REQUEST,
            Self::Conflict(_) => StatusCode::CONFLICT,
            Self::NotImplemented => StatusCode::NOT_IMPLEMENTED,
            Self::Locked => StatusCode::LOCKED,
            Self::Database(_) | Self::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct ApiErrorBody {
    pub error: ApiErrorDetail,
}

#[derive(Debug, Serialize)]
pub struct ApiErrorDetail {
    pub code: &'static str,
    pub message: String,
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = self.status();
        let code = self.code();
        // Internal details are logged, never returned to the client.
        let message = match &self {
            Self::Internal(error) => {
                tracing::error!(%error, "internal server error");
                "internal server error".to_owned()
            }
            Self::Database(error) => {
                tracing::error!(%error, "database error");
                "internal server error".to_owned()
            }
            other => other.to_string(),
        };

        (
            status,
            Json(ApiErrorBody {
                error: ApiErrorDetail { code, message },
            }),
        )
            .into_response()
    }
}

#[allow(dead_code)]
pub type ApiResult<T> = Result<T, AppError>;
