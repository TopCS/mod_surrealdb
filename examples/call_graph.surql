-- Install after cdr_graph.surql. Bridge and parent edges may precede either CDR.
DEFINE TABLE IF NOT EXISTS fs_call;
DEFINE TABLE IF NOT EXISTS fs_has_leg TYPE RELATION IN fs_call OUT fs_cdr ENFORCED;
DEFINE TABLE IF NOT EXISTS fs_spawned TYPE RELATION IN fs_cdr OUT fs_cdr;
DEFINE TABLE IF NOT EXISTS fs_bridge_event;
DEFINE TABLE IF NOT EXISTS fs_bridge TYPE RELATION IN fs_cdr OUT fs_cdr;
DEFINE INDEX IF NOT EXISTS bridge_source ON fs_bridge FIELDS source UNIQUE;
DEFINE TABLE IF NOT EXISTS fs_transfer;
DEFINE TABLE IF NOT EXISTS fs_has_transfer TYPE RELATION IN fs_cdr OUT fs_transfer ENFORCED;

DEFINE EVENT IF NOT EXISTS fs_project_bridge ON fs_bridge_event
WHEN $event = "CREATE" AND $after.leg_a AND $after.leg_b
    AND $after.leg_a != $after.leg_b AND $after.phase IN ["start", "end"]
THEN {
    LET $a = type::record("fs_cdr", $after.leg_a);
    LET $b = type::record("fs_cdr", $after.leg_b);
    RELATE $a->fs_bridge->$b SET phase = $after.phase, at_us = $after.at_us, source = $after.id;
};

DEFINE EVENT IF NOT EXISTS fs_remove_bridge ON fs_bridge_event
WHEN $event = "DELETE" THEN {
    DELETE fs_bridge WHERE source = $before.id;
};

DEFINE EVENT IF NOT EXISTS fs_project_leg ON fs_cdr
WHEN $event = "CREATE" AND ($after.call_uuid OR $after.originating_leg_uuid OR $after.transfer_history)
THEN {
    LET $leg = $after.id;
    LET $origin_uuid = $after.originating_leg_uuid;
    -- FreeSWITCH can reset a peer's call_uuid to its own UUID on unbridge.
    LET $group = IF $after.call_uuid AND $after.call_uuid != record::id($leg) {
        $after.call_uuid
    } ELSE {
        $origin_uuid ?? record::id($leg)
    };
    LET $call = type::record("fs_call", $group);
    UPSERT $call SET call_uuid = $group;
    RELATE $call->fs_has_leg->$leg;
    IF $origin_uuid AND $origin_uuid != record::id($leg) {
        LET $origin = type::record("fs_cdr", $origin_uuid);
        RELATE $origin->fs_spawned->$leg;
    };

    -- FreeSWITCH serializes stacked headers as ARRAY::entry|:entry.
    LET $history = string::replace($after.transfer_history ?? "", "ARRAY::", "");
    FOR $entry IN string::split($history, "|:") {
        LET $parts = string::split($entry, ":");
        IF array::len($parts) >= 4 AND $parts[2] IN ["bl_xfer", "att_xfer"] {
            LET $transfer = (CREATE ONLY fs_transfer SET leg = $leg,
                kind = $parts[2], epoch = $parts[0], channel_uuid = $parts[1],
                detail = array::join(array::slice($parts, 3), ":"), raw = $entry);
            LET $tid = $transfer.id;
            RELATE $leg->fs_has_transfer->$tid;
        };
    };
};

DEFINE INDEX IF NOT EXISTS transfer_leg ON fs_transfer FIELDS leg;
DEFINE EVENT IF NOT EXISTS fs_remove_transfers ON fs_cdr
WHEN $event = "DELETE" THEN {
    DELETE fs_transfer WHERE leg = $before.id;
};
