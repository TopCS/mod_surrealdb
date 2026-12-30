-- Run after examples/cdr_graph.surql in a disposable database.
BEGIN TRANSACTION;
CREATE fs_cdr:test_a SET context = "office", caller_id_number = "100", destination_number = "200";
CREATE fs_cdr:test_b SET context = "office", caller_id_number = "100", destination_number = "200";
CREATE fs_cdr:test_c SET context = "branch", caller_id_number = "anonymous", destination_number = "200";
CREATE fs_cdr:test_d SET context = "office", caller_id_number = "100";
LET $legs = SELECT * FROM fs_originated;
LET $targets = SELECT * FROM fs_dialed;
LET $nodes = SELECT * FROM fs_endpoint;
IF array::len($legs) != 3 OR array::len($targets) != 3 OR array::len($nodes) != 3 {
    THROW "Unexpected counts for repeated calls, missing numbers or contexts";
};
UPDATE fs_cdr:test_b SET destination_number = "300";
DELETE fs_cdr:test_a;
LET $remaining = SELECT VALUE ->fs_originated->fs_cdr->fs_dialed->fs_endpoint.number
    FROM ONLY fs_endpoint:["office", "100"];
IF $remaining != ["300"] { THROW "Unexpected destination after update and delete"; };
DELETE fs_cdr:test_b;
DELETE fs_cdr:test_c;
DELETE fs_cdr:test_d;
DELETE fs_endpoint:["office", "100"];
DELETE fs_endpoint:["office", "200"];
DELETE fs_endpoint:["office", "300"];
DELETE fs_endpoint:["branch", "200"];
COMMIT TRANSACTION;
