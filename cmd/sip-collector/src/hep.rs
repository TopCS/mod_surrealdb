use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::net::{IpAddr, SocketAddr};

fn ip(bytes: &[u8]) -> Option<IpAddr> {
    match bytes.len() {
        4 => Some(IpAddr::from(<[u8; 4]>::try_from(bytes).ok()?)),
        16 => Some(IpAddr::from(<[u8; 16]>::try_from(bytes).ok()?)),
        _ => None,
    }
}
fn short(b: &[u8]) -> Option<u16> {
    Some(u16::from_be_bytes(b.try_into().ok()?))
}
fn long(b: &[u8]) -> Option<u32> {
    Some(u32::from_be_bytes(b.try_into().ok()?))
}

pub fn parse(packet: &[u8]) -> Option<Value> {
    if packet.get(..4)? != b"HEP3" || short(packet.get(4..6)?)? as usize != packet.len() {
        return None;
    }
    let mut chunks: [&[u8]; 16] = [&[]; 16];
    let mut rest = &packet[6..];
    while !rest.is_empty() {
        let length = short(rest.get(4..6)?)? as usize;
        let body = rest.get(6..length)?;
        let kind = short(&rest[2..4])? as usize;
        if rest[..2] == [0, 0] && kind < chunks.len() {
            chunks[kind] = body;
        }
        rest = &rest[length..];
    }
    if chunks[11] != [1] {
        return None;
    }
    let base = if chunks[1] == [2] { 3 } else { 5 };
    let src = SocketAddr::new(ip(chunks[base])?, short(chunks[7])?);
    let dst = SocketAddr::new(ip(chunks[base + 1])?, short(chunks[8])?);
    let micros = long(chunks[10])?;
    if micros >= 1_000_000 {
        return None;
    }
    let at = u64::from(long(chunks[9])?) * 1_000_000 + u64::from(micros);
    let sip = String::from_utf8_lossy(chunks[15]);
    let (headers, body) = sip.split_once("\r\n\r\n")?;
    let mut lines = headers.lines();
    let mut first = lines.next()?.split_ascii_whitespace();
    let verb = first.next()?;
    let label = if verb == "SIP/2.0" {
        let code = first.next()?.parse::<u16>().ok()?;
        if !(100..=699).contains(&code) {
            return None;
        }
        format!("SIP {code}")
    } else if matches!(
        verb,
        "INVITE"
            | "ACK"
            | "BYE"
            | "CANCEL"
            | "PRACK"
            | "UPDATE"
            | "REFER"
            | "NOTIFY"
            | "INFO"
            | "OPTIONS"
    ) {
        verb.to_owned()
    } else {
        return None;
    };
    let mut call = None;
    let mut seq = None;
    let mut sdp = false;
    for line in lines {
        let Some((name, val)) = line.split_once(':') else {
            continue;
        };
        let val = val.trim();
        match name.trim().to_ascii_lowercase().as_str() {
            "i" | "call-id" => call = Some(val),
            "cseq" => seq = Some(val),
            "c" | "content-type" => sdp = val.eq_ignore_ascii_case("application/sdp"),
            _ => {}
        }
    }
    let id = call.filter(|id| !id.is_empty() && id.len() <= 512)?;
    let mut fields = seq?.split_ascii_whitespace();
    let n = fields.next()?.parse::<u32>().ok()?;
    let method = fields.next()?;
    if method.len() > 16 || !method.bytes().all(|c| c.is_ascii_uppercase()) {
        return None;
    }
    // Reconstruct only permitted metadata; never persist original headers or SDP secrets.
    let mut summary = format!("{label}\nCSeq: {n} {method}");
    if sdp {
        for line in body
            .lines()
            .filter(|l| l.starts_with("m=audio ") || l.starts_with("a=rtpmap:"))
            .take(16)
        {
            if line.len() < 100
                && line
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b" =:/-.".contains(&b))
            {
                summary.push('\n');
                summary.push_str(line);
            }
        }
    }
    Some(
        json!({"at_us":at,"src":src.to_string(),"dst":dst.to_string(),"label":label,
        "summary":summary,"correlation":format!("{:x}",Sha256::digest(id.as_bytes()))}),
    )
}
#[test]
fn sanitized_invite_and_malformed_chunks() {
    let mut packet = b"HEP3\0\0".to_vec();
    for (kind,bytes) in [
        (1,&[2u8][..]),(3,&[127,0,0,1]),(4,&[127,0,0,1]),(7,&[1,2]),(8,&[1,3]),
        (9,&[1,0,0,0]),(10,&[0,0,0,1]),(11,&[1]),
        (15,b"INVITE sip:private@localhost SIP/2.0\r\ni: private\r\nAuthorization: private\r\nCSeq: 1 INVITE\r\nContent-Type: application/sdp\r\n\r\nm=audio 5000 RTP/AVP 0\r\na=crypto:private\r\n")
    ] {
        packet.extend([0,0,0,kind]);
        packet.extend(((bytes.len()+6) as u16).to_be_bytes());
        packet.extend(bytes);
    }
    let size = packet.len() as u16;
    packet[4..6].copy_from_slice(&size.to_be_bytes());
    let row = parse(&packet).unwrap();
    assert!(!row.to_string().contains("private"));
    assert!(row["summary"].as_str().unwrap().contains("m=audio"));
    for n in 0..packet.len() {
        assert!(parse(&packet[..n]).is_none());
    }
    packet[11] = 0;
    assert!(parse(&packet).is_none());
}
