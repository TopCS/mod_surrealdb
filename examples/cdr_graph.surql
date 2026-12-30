-- Optional projection for the default FreeSWITCH CDR table.
DEFINE TABLE IF NOT EXISTS fs_cdr SCHEMALESS;
DEFINE TABLE IF NOT EXISTS fs_endpoint SCHEMAFULL;
DEFINE FIELD IF NOT EXISTS scope ON fs_endpoint TYPE string;
DEFINE FIELD IF NOT EXISTS number ON fs_endpoint TYPE string;
DEFINE TABLE IF NOT EXISTS fs_originated TYPE RELATION IN fs_endpoint OUT fs_cdr ENFORCED;
DEFINE TABLE IF NOT EXISTS fs_dialed TYPE RELATION IN fs_cdr OUT fs_endpoint ENFORCED;
DEFINE INDEX IF NOT EXISTS one_origin ON fs_originated FIELDS out UNIQUE;
DEFINE INDEX IF NOT EXISTS one_destination ON fs_dialed FIELDS in UNIQUE;

DEFINE EVENT IF NOT EXISTS fs_project_cdr ON fs_cdr
WHEN $event = "CREATE" OR ($event = "UPDATE" AND (
    $before.context != $after.context OR
    $before.caller_id_number != $after.caller_id_number OR
    $before.destination_number != $after.destination_number
))
THEN {
    LET $leg = $after.id;
    LET $scope = $after.context ?? "";
    IF $event = "UPDATE" {
        DELETE fs_originated WHERE out = $leg;
        DELETE fs_dialed WHERE in = $leg;
    };
    LET $src = string::trim($after.caller_id_number ?? "");
    LET $dst = string::trim($after.destination_number ?? "");
    IF string::lowercase($src) NOT IN ["", "anonymous", "unknown", "restricted", "private"] {
        LET $caller = type::record("fs_endpoint", [$scope, $src]);
        UPSERT $caller SET scope = $scope, number = $src;
        RELATE $caller->fs_originated->$leg;
    };
    IF string::lowercase($dst) NOT IN ["", "anonymous", "unknown", "restricted", "private"] {
        LET $destination = type::record("fs_endpoint", [$scope, $dst]);
        UPSERT $destination SET scope = $scope, number = $dst;
        RELATE $leg->fs_dialed->$destination;
    };
};
