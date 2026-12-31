//! ppipac server entrypoint.
//!
//! Wires configuration, shared state, the public API, and the internal bridge
//! protocol together. Route details live in `api`; real-time events in `ws`.

mod api;
mod assistant;
mod auth;
mod backup;
mod bridge;
mod caption_split;
mod config;
mod contact_names;
mod crypto;
mod db;
mod directory;
mod display_name;
mod downloads;
mod engine;
mod error;
mod link_preview;
mod local;
mod mentions;
mod models;
mod notify;
mod prefs;
mod push;
mod rules;
mod scheduler;
mod search;
mod sms;
mod state;
mod storage;
mod stt;
mod tiktok;
mod updates;
mod ws;

use std::sync::Arc;

use tokio::net::TcpListener;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

use crate::config::Config;
use crate::state::AppState;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let config = Config::from_env()?;
    init_tracing(&config.rust_log);

    let bind_addr = config.bind_addr.clone();
    let port = config.port;
    let data_dir = config.data_dir.clone();

    let state = Arc::new(AppState::new(config).await?);
    let app = api::router(state.clone())
        .merge(downloads::router())
        .merge(updates::router());

    let listener = TcpListener::bind((bind_addr.as_str(), port)).await?;
    tracing::info!(
        addr = %listener.local_addr()?,
        data_dir = %data_dir.display(),
        "ppipac server listening"
    );

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    state.shutdown().await;
    tracing::info!("ppipac server stopped");
    Ok(())
}

fn init_tracing(filter: &str) {
    let env_filter = tracing_subscriber::EnvFilter::try_new(filter)
        .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info"));
    tracing_subscriber::registry()
        .with(env_filter)
        .with(tracing_subscriber::fmt::layer().compact())
        .init();
}

async fn shutdown_signal() {
    let ctrl_c = async {
        if let Err(error) = tokio::signal::ctrl_c().await {
            tracing::error!(%error, "failed to listen for Ctrl+C");
        }
    };

    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(error) => tracing::error!(%error, "failed to listen for SIGTERM"),
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }

    tracing::info!("shutdown signal received");
}
