use std::collections::HashMap;

use crate::models::{LyricLine, Syllable};

fn parse_timestamp(tag: &str) -> Option<f64> {
    let (m_s, rest) = tag.split_once(':')?;
    let mins: f64 = m_s.trim().parse().ok()?;
    let secs: f64 = rest.trim().parse().ok()?;
    Some(mins * 60.0 + secs)
}

/// Unicode 康熙部首（U+2F00..=U+2FD5）→ 标准 CJK 汉字精确映射表（共 214 字，保留中文全角标点不变）
const KANGXI_TABLE: [char; 214] = [
    '一', '丨', '丶', '丿', '乙', '亅', '二', '亠', '人', '儿', '入', '八', '冂', '冖', '冫', '几',
    '凵', '刀', '力', '勹', '匕', '匚', '匸', '十', '卜', '卩', '厂', '厶', '又', '口', '囗', '土',
    '士', '夂', '夊', '夕', '大', '女', '子', '宀', '寸', '小', '尢', '尸', '屮', '山', '巛', '工',
    '己', '巾', '干', '幺', '广', '廴', '廾', '弋', '弓', '彐', '彡', '彳', '心', '戈', '戶', '手',
    '支', '攴', '文', '斗', '斤', '方', '无', '日', '曰', '月', '木', '欠', '止', '歹', '殳', '毋',
    '比', '毛', '氏', '气', '水', '火', '爪', '父', '爻', '爿', '片', '牙', '牛', '犬', '玄', '玉',
    '瓜', '瓦', '甘', '生', '用', '田', '疋', '疒', '癶', '白', '皮', '皿', '目', '矛', '矢', '石',
    '示', '禸', '禾', '穴', '立', '竹', '米', '糸', '缶', '网', '羊', '羽', '老', '而', '耒', '耳',
    '聿', '肉', '臣', '自', '至', '臼', '舌', '舛', '舟', '艮', '色', '艸', '虍', '虫', '血', '行',
    '衣', '襾', '見', '角', '言', '谷', '豆', '豕', '豸', '貝', '赤', '走', '足', '身', '車', '辛',
    '辰', '辵', '邑', '酉', '釆', '里', '金', '長', '門', '阜', '隶', '隹', '雨', '靑', '非', '面',
    '革', '韋', '韭', '音', '頁', '風', '飛', '食', '首', '香', '馬', '骨', '高', '髟', '鬥', '鬯',
    '鬲', '鬼', '魚', '鳥', '鹵', '鹿', '麥', '麻', '黃', '黍', '黑', '黹', '黽', '鼎', '鼓', '鼠',
    '鼻', '齊', '齒', '龍', '龜', '龠',
];

pub(crate) fn normalize_kangxi(s: &str) -> String {
    if !s.chars().any(|c| ('\u{2F00}'..='\u{2FD5}').contains(&c)) {
        return s.to_string();
    }
    s.chars()
        .map(|c| {
            let code = c as u32;
            if (0x2F00..=0x2FD5).contains(&code) {
                KANGXI_TABLE[(code - 0x2F00) as usize]
            } else {
                c
            }
        })
        .collect()
}

pub(crate) fn is_meta_or_credit_line(text: &str) -> bool {
    let normalized = normalize_kangxi(text);
    let t = normalized.trim();
    if t.is_empty() || t == "//" {
        return true;
    }
    const META_PREFIXES: &[&str] = &[
        "网易云音乐特别企划",
        "本歌曲来自",
        "本歌曲出自",
        "腾讯音乐人",
        "酷狗音乐人",
    ];
    if META_PREFIXES.iter().any(|p| t.starts_with(p)) {
        return true;
    }
    if t == "纯音乐，请欣赏" || t == "纯音乐,请欣赏" {
        return true;
    }
    let lower = t.to_ascii_lowercase();
    for en in [
        "lyrics by ",
        "composed by ",
        "written by ",
        "produced by ",
        "arranged by ",
        "mixed by ",
        "mastered by ",
        "programmed by ",
    ] {
        if lower.starts_with(en) {
            return true;
        }
    }
    // 中文 credits：必须同时满足「角色词开头」且「含中/英文冒号」，避免误伤正常歌词
    if !(t.contains('：') || t.contains(':')) {
        return false;
    }
    const CREDIT_ROLES: &[&str] = &[
        "作词", "作詞", "作曲", "填词", "填詞", "编曲", "編曲",
        "制作", "製作", "监制", "監製", "混音", "母带", "母帶",
        "录音", "錄音", "音编", "修音", "人声", "人聲", "和声", "和聲", "和音",
        "配唱", "吉他", "贝斯", "貝斯", "鼓", "键盘", "鍵盤",
        "钢琴", "鋼琴", "弦乐", "弦樂", "管弦", "指挥", "指揮",
        "萨克斯", "小提琴", "大提琴", "出品", "联合出品", "音乐总监", "艺人经纪", "策划",
        "宣发", "发行", "發行", "统筹", "統籌", "封面", "文案",
        "企划", "企劃", "经纪公司", "經紀公司", "版权", "版權",
        "词", "曲", "唱", "原唱", "翻唱", "演唱", "原曲", "改编", "改編",
        "OP", "SP", "Lyrics", "Composed", "Written", "Produced",
        "Arranged", "Mixed", "Mastered", "Programmed", "Drums",
        "Bass", "Guitar", "Piano", "Strings", "Backing", "Vocal", "Recording",
    ];
    CREDIT_ROLES.iter().any(|role| {
        if t.starts_with(role) {
            return true;
        }
        lower.starts_with(&role.to_ascii_lowercase())
    })
}

pub fn parse_lrc(lrc: &str, tlrc: Option<&str>) -> Vec<LyricLine> {
    let mut offset_sec: f64 = 0.0;
    for raw_line in lrc.lines() {
        let line = raw_line.trim();
        let lower = line.to_ascii_lowercase();
        if let Some(inner) = lower
            .strip_prefix("[offset:")
            .and_then(|s| s.strip_suffix(']'))
        {
            if let Ok(ms) = inner.trim().parse::<f64>() {
                offset_sec = (ms / 1000.0).clamp(-15.0, 15.0);
                break;
            }
        }
    }

    let mut trans_map: HashMap<i64, String> = HashMap::new();
    if let Some(t) = tlrc {
        for raw_line in t.lines() {
            let mut rest = raw_line.trim();
            let mut times = Vec::new();
            while let Some(after_open) = rest.strip_prefix('[') {
                if let Some((tag, after)) = after_open.split_once(']') {
                    if let Some(sec) = parse_timestamp(tag) {
                        times.push(sec);
                        rest = after;
                        continue;
                    }
                }
                break;
            }
            let text = rest.trim();
            if !text.is_empty() && text != "//" {
                for sec in times {
                    trans_map.insert((sec * 100.0).round() as i64, text.to_string());
                }
            }
        }
    }

    let mut lines = Vec::new();
    for raw_line in lrc.lines() {
        let mut rest = raw_line.trim();
        let mut times = Vec::new();
        while let Some(after_open) = rest.strip_prefix('[') {
            if let Some((tag, after)) = after_open.split_once(']') {
                if let Some(sec) = parse_timestamp(tag) {
                    times.push(sec);
                    rest = after;
                    continue;
                }
            }
            break;
        }
        if times.is_empty() {
            continue;
        }

        let mut syllables: Vec<Syllable> = Vec::new();
        let mut plain = String::new();
        if rest.contains('<') && rest.contains('>') {
            let mut cursor = rest;
            while let Some(pos) = cursor.find('<') {
                plain.push_str(&cursor[..pos]);
                let after = &cursor[pos + 1..];
                if let Some(end) = after.find('>') {
                    let tag = &after[..end];
                    let next = &after[end + 1..];
                    let seg_end = next.find('<').unwrap_or(next.len());
                    let seg = &next[..seg_end];
                    if let Some(sec) = parse_timestamp(tag) {
                        if !seg.is_empty() {
                            let clean_seg = normalize_kangxi(seg);
                            syllables.push(Syllable {
                                time: sec,
                                duration: None,
                                text: clean_seg.clone(),
                            });
                            plain.push_str(&clean_seg);
                        }
                        cursor = &next[seg_end..];
                        continue;
                    }
                }
                plain.push('<');
                cursor = after;
            }
            plain.push_str(&normalize_kangxi(cursor));
        } else {
            plain.push_str(&normalize_kangxi(rest));
        }

        let text = plain.trim().to_string();
        if is_meta_or_credit_line(&text) {
            continue;
        }

        for sec in times {
            let adjusted = (sec - offset_sec).max(0.0);
            let key = (sec * 100.0).round() as i64;
            let trans_text = trans_map.get(&key).cloned().or_else(|| {
                trans_map
                    .iter()
                    .find(|(k, _)| (*k - key).abs() <= 50)
                    .map(|(_, v)| v.clone())
            });
            let adj_syllables = if syllables.is_empty() {
                None
            } else {
                Some(
                    syllables
                        .iter()
                        .map(|sy| Syllable {
                            time: (sy.time - offset_sec).max(0.0),
                            duration: sy.duration,
                            text: sy.text.clone(),
                        })
                        .collect(),
                )
            };
            lines.push(LyricLine {
                time: adjusted,
                end_time: None,
                text: text.clone(),
                trans_text,
                syllables: adj_syllables,
            });
        }
    }

    lines.sort_by(|a, b| a.time.partial_cmp(&b.time).unwrap_or(std::cmp::Ordering::Equal));
    lines
}

/// 解析网易云 YRC 毫秒级真实逐字歌词：`[lineStartMs,lineDurMs](sylStartMs,sylDurMs,flag)字`
pub fn parse_yrc(yrc: &str, tlrc: Option<&str>) -> Vec<LyricLine> {
    let mut trans_map: HashMap<i64, String> = HashMap::new();
    if let Some(t) = tlrc {
        for raw_line in t.lines() {
            let mut rest = raw_line.trim();
            let mut times = Vec::new();
            while let Some(after_open) = rest.strip_prefix('[') {
                if let Some((tag, after)) = after_open.split_once(']') {
                    if let Some(sec) = parse_timestamp(tag) {
                        times.push(sec);
                        rest = after;
                        continue;
                    }
                }
                break;
            }
            let text = rest.trim();
            if !text.is_empty() && text != "//" {
                for sec in times {
                    trans_map.insert((sec * 100.0).round() as i64, text.to_string());
                }
            }
        }
    }

    let mut lines = Vec::new();
    for raw_line in yrc.lines() {
        let line = raw_line.trim();
        let Some(after_open) = line.strip_prefix('[') else {
            continue;
        };
        let Some((header, body)) = after_open.split_once(']') else {
            continue;
        };
        let Some((start_s, dur_s)) = header.split_once(',') else {
            continue;
        };
        let (Ok(line_start_ms), Ok(line_dur_ms)) = (
            start_s.trim().parse::<f64>(),
            dur_s.trim().parse::<f64>(),
        ) else {
            continue;
        };

        let mut syllables: Vec<Syllable> = Vec::new();
        let mut full_text = String::new();
        let mut cursor = body;
        while let Some(open_pos) = cursor.find('(') {
            let after_p = &cursor[open_pos + 1..];
            let Some(close_pos) = after_p.find(')') else {
                break;
            };
            let meta = &after_p[..close_pos];
            let after_meta = &after_p[close_pos + 1..];
            let seg_end = after_meta.find('(').unwrap_or(after_meta.len());
            let seg = &after_meta[..seg_end];

            let mut parts = meta.split(',');
            if let (Some(s_ms), Some(d_ms)) = (
                parts.next().and_then(|v| v.trim().parse::<f64>().ok()),
                parts.next().and_then(|v| v.trim().parse::<f64>().ok()),
            ) {
                if !seg.is_empty() {
                    let abs_start_ms = if s_ms + 5.0 >= line_start_ms {
                        s_ms
                    } else {
                        line_start_ms + s_ms
                    };
                    let clean_seg = normalize_kangxi(seg);
                    syllables.push(Syllable {
                        time: (abs_start_ms / 1000.0).max(0.0),
                        duration: Some((d_ms.max(10.0)) / 1000.0),
                        text: clean_seg.clone(),
                    });
                    full_text.push_str(&clean_seg);
                }
            }
            cursor = &after_meta[seg_end..];
        }

        let trimmed = full_text.trim().to_string();
        if is_meta_or_credit_line(&trimmed) {
            continue;
        }
        let sec = (line_start_ms / 1000.0).max(0.0);
        let end_sec = ((line_start_ms + line_dur_ms.max(0.0)) / 1000.0).max(sec);
        let key = (sec * 100.0).round() as i64;
        let trans_text = trans_map.get(&key).cloned().or_else(|| {
            trans_map
                .iter()
                .find(|(k, _)| (*k - key).abs() <= 55)
                .map(|(_, v)| v.clone())
        });
        lines.push(LyricLine {
            time: sec,
            end_time: Some(end_sec),
            text: trimmed,
            trans_text,
            syllables: if syllables.is_empty() {
                None
            } else {
                Some(syllables)
            },
        });
    }

    lines.sort_by(|a, b| a.time.partial_cmp(&b.time).unwrap_or(std::cmp::Ordering::Equal));
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_trailing_credits_without_dropping_lyrics() {
        assert!(is_meta_or_credit_line("人声录音师：Cy.s"));
        assert!(is_meta_or_credit_line("人声录音棚：QuarkStudio成都"));
        assert!(is_meta_or_credit_line("弦乐编写：赵建飞"));
        assert!(is_meta_or_credit_line("音编修音：谭玉堂"));
        assert!(is_meta_or_credit_line("艺人经纪：青小桔@青桔娱乐"));
        assert!(is_meta_or_credit_line("出品人：李淘@青桔音乐"));
        assert!(is_meta_or_credit_line("混音：178ky"));
        assert!(is_meta_or_credit_line("封面：郑润泽"));
        assert!(is_meta_or_credit_line("经纪公司：武汉青桔音乐"));
        assert!(is_meta_or_credit_line("网易云音乐特别企划"));
        assert!(is_meta_or_credit_line("Lyrics by John Doe"));
        assert!(!is_meta_or_credit_line("吉他轻轻响起"));
        assert!(!is_meta_or_credit_line("封面上的微笑依然清晰"));
        assert!(!is_meta_or_credit_line("今年的第一场雪你没陪我看"));
    }

    #[test]
    fn parse_yrc_strips_credit_lines() {
        let yrc = "[1000,1000](1000,500,0)作词：(1500,500,0)张三\n\
                   [5000,2000](5000,1000,0)你(6000,1000,0)好\n\
                   [240000,1000](240000,500,0)人声录音棚：(240500,500,0)Quark";
        let lines = parse_yrc(yrc, None);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].text, "你好");
    }

    #[test]
    fn kangxi_table_normalizes_radicals_and_filters_credits() {
        assert_eq!(KANGXI_TABLE.len(), 214);
        assert_eq!(normalize_kangxi("\u{2F00}"), "一");
        assert_eq!(normalize_kangxi("\u{2F08}"), "人");
        assert_eq!(normalize_kangxi("\u{2F30}"), "己");
        assert_eq!(normalize_kangxi("\u{2F3C}"), "心");
        assert_eq!(normalize_kangxi("\u{2F55}"), "火");
        assert_eq!(normalize_kangxi("\u{2F7D}"), "而");
        assert_eq!(normalize_kangxi("\u{2F83}"), "自");
        assert_eq!(normalize_kangxi("\u{2FAF}"), "面");
        assert_eq!(normalize_kangxi("\u{2FB3}"), "音");
        assert_eq!(normalize_kangxi("\u{2FD5}"), "龠");
        assert!(is_meta_or_credit_line("混\u{2FB3}：TC"));
        assert!(is_meta_or_credit_line("封\u{2FAF}：Ms.CANG"));
        assert_eq!(normalize_kangxi("你总问在\u{2F00}起"), "你总问在一起");
        assert_eq!(normalize_kangxi("扑\u{2FAF}\u{2F7D}来"), "扑面而来");
        assert_eq!(normalize_kangxi("烈\u{2F55}"), "烈火");
    }
}
