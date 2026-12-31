mod hep;
use reqwest::blocking::Client;
use serde_json::{json, Value};
use std::{
    env,
    net::UdpSocket,
    time::{Duration, Instant},
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let url = format!("{}/rpc", env::var("SURREALDB_URL")?.trim_end_matches('/'));
    let user = env::var("SURREAL_USER")?;
    let pass = env::var("SURREAL_PASS")?;
    let ns = env::var("SURREAL_NS")?;
    let db = env::var("SURREAL_DB")?;
    let hours = env::var("RETENTION_HOURS")
        .unwrap_or_else(|_| "24".into())
        .parse::<u32>()?;
    assert!((1..=720).contains(&hours));
    let client = Client::builder().timeout(Duration::from_secs(3)).build()?;
    let query = |sql: &str, rows: &[Value]| -> bool {
        let body = json!({"id":1,"method":"query","params":[sql,{"rows":rows}]});
        let result = client
            .post(&url)
            .basic_auth(&user, Some(&pass))
            .header("surreal-ns", &ns)
            .header("surreal-db", &db)
            .json(&body)
            .send()
            .and_then(|r| r.error_for_status())
            .and_then(|r| r.json::<Value>());
        matches!(result,Ok(v) if v["result"][0]["status"]=="OK")
    };
    let socket = UdpSocket::bind("0.0.0.0:9060")?;
    socket.set_read_timeout(Some(Duration::from_millis(100)))?;
    let mut buf = [0; 65535];
    let mut rows = Vec::new();
    let mut last = Instant::now();
    let mut cleanup = Instant::now();
    let mut dropped = 0u64;
    let mut logged = Instant::now();
    // The OS UDP receive buffer is the only backlog while a batch is in flight.
    loop {
        match socket.recv(&mut buf) {
            Ok(n) => {
                if let Some(row) = hep::parse(&buf[..n]) {
                    rows.push(row)
                }
            }
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            Err(e) => return Err(e.into()),
        }
        if !rows.is_empty() && (rows.len() >= 100 || last.elapsed() >= Duration::from_millis(100)) {
            if !query("INSERT INTO fs_sip $rows RETURN NONE", &rows) {
                dropped += rows.len() as u64;
            }
            rows.clear();
            last = Instant::now();
        }
        if dropped > 0 && logged.elapsed() >= Duration::from_secs(5) {
            eprintln!("Dropped {dropped} SIP observations");
            dropped = 0;
            logged = Instant::now();
        }
        if cleanup.elapsed() >= Duration::from_secs(60) {
            if !query(
                &format!("DELETE fs_sip WHERE received < time::now() - {hours}h RETURN NONE"),
                &[],
            ) {
                eprintln!("SIP retention failed");
            }
            cleanup = Instant::now();
        }
    }
}
