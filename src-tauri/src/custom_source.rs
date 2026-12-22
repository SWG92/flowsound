use std::time::Duration;

use reqwest::header::USER_AGENT;
use serde_json::Value;

use crate::models::Song;
use crate::providers::{bitrate_for, UA};

pub async fn custom_source_url(
    client: &reqwest::Client,
    song: &Song,
    quality: &str,
    template: &str,
) -> Result<String, String> {
    let tpl = template.trim();
    if tpl.is_empty() || (!tpl.starts_with("http://") && !tpl.starts_with("https://")) {
        return Ok(String::new());
    }
    if let Ok(parsed) = reqwest::Url::parse(tpl) {
        if let Some(host) = parsed.host_str() {
            let h = host.to_ascii_lowercase();
            if h == "169.254.169.254" || h == "metadata.google.internal" {
                return Err("不允许访问云元数据地址".to_string());
            }
        }
    } else {
        return Err("自定义音源 URL 格式无效".to_string());
    }
    let artist = song.artists.first().map(|a| a.name.as_str()).unwrap_or("");
    let platform = song.platform.as_deref().unwrap_or("netease");
    let pid = song.platform_id.clone().unwrap_or_else(|| song.id.to_string());
    let br = bitrate_for(quality);

    let url = if tpl.contains("{name}") || tpl.contains("{id}") || tpl.contains("{artist}") {
        tpl.replace("{name}", &urlencoding::encode(&song.name))
            .replace("{artist}", &urlencoding::encode(artist))
            .replace("{id}", &urlencoding::encode(&pid))
            .replace("{platform}", &urlencoding::encode(platform))
            .replace("{br}", br)
    } else {
        let sep = if tpl.contains('?') { "&" } else { "?" };
        format!(
            "{tpl}{sep}name={}&artist={}&id={}&platform={}&br={br}",
            urlencoding::encode(&song.name),
            urlencoding::encode(artist),
            urlencoding::encode(&pid),
            urlencoding::encode(platform),
        )
    };

    let resp = tokio::time::timeout(
        Duration::from_millis(2800),
        client.get(&url).header(USER_AGENT, UA).send(),
    )
    .await
    .map_err(|_| "Custom source timeout".to_string())?
    .map_err(|e| format!("Custom source error: {e}"))?;

    if !resp.status().is_success() {
        return Ok(String::new());
    }
    let text = resp.text().await.unwrap_or_default();
    let trimmed = text.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Ok(trimmed.to_string());
    }
    let Ok(json) = serde_json::from_str::<Value>(trimmed) else {
        return Ok(String::new());
    };
    let found = json
        .get("url")
        .and_then(|u| u.as_str())
        .or_else(|| {
            json.get("data")
                .and_then(|d| d.get("url"))
                .and_then(|u| u.as_str())
        })
        .or_else(|| {
            json.get("data")
                .and_then(|d| d.as_array())
                .and_then(|a| a.first())
                .and_then(|i| i.get("url"))
                .and_then(|u| u.as_str())
        })
        .unwrap_or("");
    if found.starts_with("http://") || found.starts_with("https://") {
        Ok(found.to_string())
    } else {
        Ok(String::new())
    }
}
