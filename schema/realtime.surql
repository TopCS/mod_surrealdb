-- Install in a dedicated database. Keep raw headers and credentials private.
DEFINE TABLE IF NOT EXISTS fs_events PERMISSIONS NONE;
DEFINE TABLE IF NOT EXISTS fs_viewer SCHEMAFULL PERMISSIONS NONE;
DEFINE FIELD IF NOT EXISTS login ON fs_viewer TYPE string;
DEFINE FIELD IF NOT EXISTS hash ON fs_viewer TYPE string;
DEFINE INDEX IF NOT EXISTS viewer_login ON fs_viewer FIELDS login UNIQUE;
DEFINE ACCESS IF NOT EXISTS console ON DATABASE TYPE RECORD
    SIGNIN (SELECT * FROM fs_viewer WHERE login = $login AND crypto::argon2::compare(hash, $pass))
    DURATION FOR TOKEN 1h, FOR SESSION 1h;

DEFINE TABLE IF NOT EXISTS fs_node PERMISSIONS FOR select WHERE record::tb($auth) = "fs_viewer";
DEFINE TABLE IF NOT EXISTS fs_channel PERMISSIONS FOR select WHERE record::tb($auth) = "fs_viewer";
DEFINE TABLE IF NOT EXISTS fs_live_bridge TYPE RELATION IN fs_channel OUT fs_channel
    PERMISSIONS FOR select WHERE record::tb($auth) = "fs_viewer";
DEFINE INDEX IF NOT EXISTS channels_by_node ON fs_channel FIELDS node, active;
DEFINE INDEX IF NOT EXISTS bridges_by_node ON fs_live_bridge FIELDS node, active;

-- Keep closed rows as watermarks. Order independently by source time and sequence.
DEFINE EVENT OVERWRITE fs_realtime ON fs_events
WHEN $event = "CREATE" AND $after.`Core-UUID` AND $after.`Event-Name` IN [
    "HEARTBEAT", "CHANNEL_CREATE", "CHANNEL_PROGRESS", "CHANNEL_PROGRESS_MEDIA",
    "CHANNEL_ANSWER", "CHANNEL_HOLD", "CHANNEL_UNHOLD", "CHANNEL_BRIDGE",
    "CHANNEL_UNBRIDGE", "CHANNEL_HANGUP_COMPLETE", "CHANNEL_DESTROY", "FS_SNAPSHOT"
] THEN {
    LET $core = $after.`Core-UUID`;
    LET $node = type::record("fs_node", $core);
    LET $kind = $after.`Event-Name`;
    LET $us = <int>$after.`Event-Date-Timestamp`;
    LET $clock = [$us, <int>($after.`Event-Sequence` ?? 0)];
    LET $previous = SELECT * FROM ONLY $node;
    IF !$previous OR $clock > $previous.clock {
        UPSERT $node SET hostname = $after.`FreeSWITCH-Hostname` ?? $previous.hostname,
            clock = $clock, seen = time::now();
    };
    IF $kind = "HEARTBEAT" AND (!$previous.heartbeat OR $clock > $previous.heartbeat) {
        UPDATE $node SET heartbeat = $clock, heartbeat_at = time::from_micros($us);
    };

    IF $kind = "FS_SNAPSHOT" AND type::is_array($after.channels) AND type::is_array($after.bridges)
        AND (!$previous.snapshot OR $clock > $previous.snapshot) {
        UPDATE $node SET snapshot = $clock;
        UPDATE fs_channel SET active = false, state = "CLOSED", clock = $clock, inferred_close = true
            WHERE node = $node AND active AND clock < $clock AND uuid NOT IN $after.channels;
        UPDATE fs_live_bridge SET active = false, clock = $clock
            WHERE node = $node AND active AND clock < $clock AND pair NOT IN $after.bridges;
    };

    LET $uuid = $after.`Unique-ID`;
    IF $uuid AND $kind NOT IN ["HEARTBEAT", "FS_SNAPSHOT", "CHANNEL_BRIDGE", "CHANNEL_UNBRIDGE"]
        AND (!$previous.snapshot OR $clock > $previous.snapshot) {
        LET $id = type::record("fs_channel", [$core, $uuid]);
        LET $old = SELECT * FROM ONLY $id;
        LET $closed = $kind IN ["CHANNEL_HANGUP_COMPLETE", "CHANNEL_DESTROY"];
        IF !$old OR ($clock > $old.clock AND ($old.active OR $closed OR $old.inferred_close)) {
            LET $group = $after.`Channel-Call-UUID`;
            LET $root = IF $group AND $group != $uuid { $group } ELSE {
                $after.variable_originating_leg_uuid ?? $old.call_uuid ?? $uuid
            };
            LET $state = IF $closed { "CLOSED" }
                ELSE IF $kind = "CHANNEL_HOLD" { "HELD" }
                ELSE IF $kind IN ["CHANNEL_ANSWER", "CHANNEL_UNHOLD"] { "ANSWERED" }
                ELSE IF $kind = "CHANNEL_CREATE" { "CREATED" }
                ELSE { "RINGING" };
            UPSERT $id SET node = $node, uuid = $uuid, clock = $clock, active = !$closed,
                state = $state, call_uuid = $root, inferred_close = false,
                caller = $after.`Caller-Caller-ID-Number` ?? $old.caller,
                destination = $after.`Caller-Destination-Number` ?? $old.destination,
                direction = $after.`Call-Direction` ?? $old.direction,
                cause = $after.`Hangup-Cause` ?? $old.cause;
            IF $closed {
                UPDATE fs_live_bridge SET active = false, clock = $clock
                    WHERE node = $node AND (in = $id OR out = $id) AND clock < $clock;
            };
        };
    };

    LET $a = $after.`Bridge-A-Unique-ID`;
    LET $b = $after.`Bridge-B-Unique-ID`;
    IF $kind IN ["CHANNEL_BRIDGE", "CHANNEL_UNBRIDGE"] AND $a AND $b AND $a != $b
        AND (!$previous.snapshot OR $clock > $previous.snapshot) {
        LET $pair = array::sort([$a, $b]);
        LET $edge = type::record("fs_live_bridge", [$core, $pair[0], $pair[1]]);
        LET $left = type::record("fs_channel", [$core, $pair[0]]);
        LET $right = type::record("fs_channel", [$core, $pair[1]]);
        LET $existing = SELECT * FROM ONLY $edge;
        LET $open = $kind = "CHANNEL_BRIDGE" AND $left.active != false AND $right.active != false;
        IF !$existing {
            RELATE $left->$edge->$right SET node = $node, pair = $pair, active = $open, clock = $clock;
        } ELSE IF $clock > $existing.clock {
            UPDATE $edge SET active = $open, clock = $clock;
        };
    };
};
