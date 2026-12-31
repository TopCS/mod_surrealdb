-- Publish only the fields needed for read-only conversation inspection.
DEFINE TABLE IF NOT EXISTS fs_sip PERMISSIONS FOR select WHERE record::tb($auth) = "fs_viewer";
DEFINE FIELD IF NOT EXISTS received ON fs_sip TYPE datetime DEFAULT time::now();
DEFINE INDEX IF NOT EXISTS sip_dialog ON fs_sip FIELDS correlation, at_us;
DEFINE INDEX IF NOT EXISTS sip_expiry ON fs_sip FIELDS received;
DEFINE TABLE IF NOT EXISTS fs_history PERMISSIONS FOR select WHERE record::tb($auth) = "fs_viewer";
DEFINE INDEX IF NOT EXISTS recent_history ON fs_history FIELDS ended;
DEFINE EVENT OVERWRITE fs_project_history ON fs_cdr THEN {
    IF $event = "DELETE" {
        DELETE type::record("fs_history", record::id($before.id));
    } ELSE {
        LET $uuid = record::id($after.id);
        LET $group = IF $after.call_uuid AND $after.call_uuid != $uuid {
            $after.call_uuid
        } ELSE { $after.originating_leg_uuid ?? $uuid };
        UPSERT type::record("fs_history", $uuid) CONTENT {
            uuid: $uuid, call_uuid: $group, origin: $after.originating_leg_uuid,
            caller: $after.caller_id_number, destination: $after.destination_number,
            direction: $after.direction, cause: $after.hangup_cause,
            sip_key: IF $after.sip_call_id { crypto::sha256($after.sip_call_id) } ELSE { NONE },
            sip_disposition: $after.sip_disposition, sip_status: $after.sip_status,
            progress: $after.progress_epoch,
            started: $after.start_epoch, ended: $after.end_epoch, duration: $after.duration,
            answer: $after.answer_epoch, billsec: $after.billsec,
            gateway: $after.gateway, codec: $after.codec, mos: $after.mos,
            loss_rate: $after.loss_rate, jitter_max_variance: $after.jitter_max_variance,
            pdd_ms: $after.pdd_ms, rtt_ms: $after.rtt_ms,
            core: $after.core_uuid,
            transferred: !!$after.transfer_history, transfers: []
        };
        -- Keep raw transfer details and SIP identifiers out of viewer records.
        FOR $entry IN string::split(string::replace($after.transfer_history ?? "", "ARRAY::", ""), "|:") {
            LET $parts = string::split($entry, ":");
            IF array::len($parts) >= 4 AND $parts[2] IN ["bl_xfer", "att_xfer"] {
                UPDATE type::record("fs_history", $uuid) SET transfers += { epoch: $parts[0], kind: $parts[2] };
            };
        };
    };
};

DEFINE TABLE IF NOT EXISTS fs_history_bridge PERMISSIONS FOR select WHERE record::tb($auth) = "fs_viewer";
DEFINE INDEX IF NOT EXISTS recent_bridges ON fs_history_bridge FIELDS at_us;
DEFINE EVENT IF NOT EXISTS fs_history_edge ON fs_bridge_event THEN {
    IF $event = "DELETE" {
        DELETE type::record("fs_history_bridge", record::id($before.id));
    } ELSE IF $after.leg_a AND $after.leg_b {
        UPSERT type::record("fs_history_bridge", record::id($after.id)) CONTENT {
            pair: [$after.leg_a, $after.leg_b], phase: $after.phase, at_us: $after.at_us
        };
    };
};
