import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'

type Host = { id: string; service: string; owner: string; generation: string; instance: string | null; tokenHash: string }

export let createHostPresence = (pool: Pool, host: Host) => {
  // A runtime keeps its generation across reconnects. A socket must only update its own registration.
  let identity = [host.id, host.service, host.generation, randomUUID()]
  let credentials = [...identity, host.owner, host.tokenHash]
  let matches = 'host=$1 AND service=$2 AND generation=$3 AND relay_connection=$4'
  // Accounts requires a report within 90 seconds. Expired registrations must authenticate again.
  let active = `${matches} AND connected AND seen>now()-interval '90 seconds'
    AND EXISTS (SELECT 1 FROM bmux_services WHERE id=$2 AND owner=$5 AND token_hash=$6 AND NOT revoked)`

  let register = async () => {
    let result = await pool.query(`
      WITH registered AS (
        INSERT INTO bmux_host_presence AS p (host,service,generation,relay_connection,instance)
        SELECT $1,id,$3,$4,$7 FROM bmux_services
        WHERE id=$2 AND owner=$5 AND token_hash=$6 AND NOT revoked FOR SHARE
        ON CONFLICT(host) DO UPDATE SET service=excluded.service,generation=excluded.generation,
          relay_connection=excluded.relay_connection,instance=excluded.instance,
          sessions='[]',capabilities='{}',connected=true,seen=now()
        WHERE NOT p.connected OR p.seen<=now()-interval '90 seconds'
           OR (p.service=excluded.service AND p.generation=excluded.generation
               AND p.instance IS NOT DISTINCT FROM excluded.instance)
        RETURNING host,service,generation
      ), expired AS (
        UPDATE bmux_attention a SET status='expired',resolved_at=now(),revision=revision+1
        FROM registered r WHERE a.service=r.service AND a.host=r.host AND a.generation<>r.generation
          AND a.status IN ('pending','verifying')
      )
      SELECT 1 FROM registered`, [...credentials, host.instance])
    return result.rowCount === 1
  }

  let heartbeat = async () => (await pool.query(
    `UPDATE bmux_host_presence SET seen=now() WHERE ${active}`, credentials)).rowCount === 1

  let report = async (sessions: unknown, capabilities: unknown) => (await pool.query(
    `UPDATE bmux_host_presence SET sessions=$7,capabilities=$8 WHERE ${active}`,
    [...credentials, JSON.stringify(sessions), JSON.stringify(capabilities)])).rowCount === 1

  let disconnect = () => pool.query(`
    WITH closed AS (
      UPDATE bmux_host_presence SET connected=false WHERE ${matches} RETURNING host,generation
    )
    DELETE FROM bmux_stream_leases l USING closed c WHERE l.host=c.host AND l.generation=c.generation`, identity)

  return { register, heartbeat, report, disconnect }
}
