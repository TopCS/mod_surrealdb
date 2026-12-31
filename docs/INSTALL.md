# Install a SurrealSwitch release

Use a trusted release directory matching your host architecture. Verify the
checksums from that directory (checksums alone do not authenticate a source):

```sh
sha256sum -c SHA256SUMS
docker load -i images.tar.gz
```

The archive contains both application images. Docker still needs access to
the base service images for standalone deployments. Keep release.env with
the bundle. Do not rebuild from this directory.

## Console

For an existing database, apply schema/realtime.surql, examples/cdr_graph.surql,
examples/call_graph.surql and schema/history.surql in order after reviewing
and backing up. Use an existing console viewer. Replace the example hostname:

```sh
DB_HOST=db.example.org DB_PORT=443 DB_SCHEME=https \
  docker compose --env-file release.env -f compose.external.yml up -d --no-build
```

For a new standalone deployment set independent SURREAL_PASS and
VIEWER_PASSWORD secrets in a private .env as described in console/README.md.

```sh
docker compose --env-file release.env --env-file .env up -d --no-build
```

Visit http://127.0.0.1:8080. For the optional SIP collector follow the
configuration in console/README.md, adding -f compose.yml -f compose.sip.yml
before up and retaining --no-build. Never enable capture by default.

## Module

Select one package from packages/ matching Debian suite, architecture and
the installed FreeSWITCH release. The source matrix requires the matching
/usr/local/freeswitch/lib/pkgconfig/freeswitch.pc and module path
/usr/local/freeswitch/mod. Inspect the package with dpkg-deb -I first.
Install with `sudo apt install ./packages/<channel>/<arch>/<file>.deb`
using the actual filename. This does not install FreeSWITCH or restart it.
Review /usr/share/doc/freeswitch-mod-surrealdb/examples/surrealdb.conf.xml,
configure a dedicated database writer in the active autoload directory,
and load mod_surrealdb. For upgrades back up the old package and configuration
and schedule a controlled restart so both shared libraries reload together.
