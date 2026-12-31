use std::process::ExitCode;

use orbit_server::{build_router, config::Config, state::AppState};
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> ExitCode {
    init_tracing();

    let config = match Config::from_env() {
        Ok(config) => config,
        Err(error) => {
            eprintln!("Configuration error: {error}");
            return ExitCode::from(2);
        }
    };

    let bind_addr = format!("{}:{}", config.host, config.port);
    let web_dir = config.web_dir.clone();
    let open_demo_mode = !config.require_auth;

    let state = AppState::new(config);
    let app = build_router(state);

    let listener = match TcpListener::bind(&bind_addr).await {
        Ok(listener) => listener,
        Err(error) => {
            eprintln!("Failed to bind {bind_addr}: {error}");
            return ExitCode::from(1);
        }
    };
    let local_addr = listener
        .local_addr()
        .map(|addr| addr.to_string())
        .unwrap_or(bind_addr);

    let web_info = web_dir
        .as_ref()
        .filter(|dir| dir.join("index.html").is_file())
        .map(|dir| dir.display().to_string())
        .unwrap_or_else(|| "disabled".to_string());

    tracing::info!("Orbit showcase backend listening on http://{local_addr}");
    tracing::info!(
        "API: http://{local_addr}/api | WS: ws://{local_addr}/ws | static web: {web_info} | open demo mode: {open_demo_mode}"
    );

    if let Err(error) = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
    {
        eprintln!("Server error: {error}");
        return ExitCode::from(1);
    }
    ExitCode::SUCCESS
}

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("orbit_backend=info,tower_http=info"));
    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .try_init();
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}
