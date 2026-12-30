-- Use an empty disposable database with both graph scripts installed.
BEGIN TRANSACTION;
CREATE fs_bridge_event:first SET leg_a = "a", leg_b = "b", phase = "start", at_us = 10;
CREATE fs_bridge_event:last SET leg_a = "a", leg_b = "b", phase = "end", at_us = 20;
CREATE fs_bridge_event:next SET leg_a = "a", leg_b = "c", phase = "start", at_us = 30;
IF array::len(SELECT * FROM fs_cdr) != 0 { THROW "Premature CDR"; };
CREATE fs_cdr:b SET call_uuid = "b", originating_leg_uuid = "a";
CREATE fs_cdr:c SET call_uuid = "a", originating_leg_uuid = "a";
CREATE fs_cdr:a SET call_uuid = "a",
    transfer_history = "ARRAY::20:a:bl_xfer:300/office/XML|:21:a:att_xfer:100@pbx/300@pbx|:bad";
LET $legs = SELECT VALUE ->fs_has_leg->fs_cdr FROM ONLY fs_call:a;
LET $children = SELECT VALUE ->fs_spawned->fs_cdr FROM ONLY fs_cdr:a;
IF array::len($legs) != 3 OR array::len($children) != 2 { THROW "Incorrect leg grouping"; };
LET $starts = SELECT VALUE out FROM fs_bridge WHERE in = fs_cdr:a AND phase = "start" ORDER BY at_us;
IF $starts != [fs_cdr:b, fs_cdr:c] { THROW "Incorrect bridge sequence"; };
LET $kinds = SELECT VALUE ->fs_has_transfer->fs_transfer.kind FROM ONLY fs_cdr:a;
IF "bl_xfer" NOT IN $kinds OR "att_xfer" NOT IN $kinds { THROW "Missing transfers"; };
DELETE fs_bridge_event:first;
IF array::len(SELECT * FROM fs_bridge) != 2 { THROW "Incorrect bridge deletion"; };
DELETE fs_bridge_event:last;
DELETE fs_bridge_event:next;
DELETE fs_cdr:a;
DELETE fs_cdr:b;
DELETE fs_cdr:c;
DELETE fs_call:a;
IF array::len(SELECT * FROM fs_transfer) != 0 { THROW "Orphan transfer"; };
COMMIT TRANSACTION;
