export function schedulerQuery(owner, term, schemas) {
  const binds = { owner, term };
  const allowed = schemas.map((schema, index) => {
    const key = "schema" + index;
    binds[key] = schema;
    return ":" + key;
  });
  const sql = `SELECT j.job_name, j.job_subname, j.enabled, j.state,
      j.job_type, j.job_action, j.program_owner, j.program_name,
      p.program_type, p.program_action, j.schedule_type, j.schedule_owner,
      j.schedule_name, j.repeat_interval, j.next_run_date
    FROM sys.all_scheduler_jobs j
    LEFT JOIN sys.all_scheduler_programs p
      ON p.owner = j.program_owner AND p.program_name = j.program_name
      AND p.owner IN (${allowed.join(", ")})
    WHERE j.owner = :owner AND (
      :term IS NULL OR instr(upper(j.job_name), upper(:term)) > 0
      OR instr(upper(j.job_action), upper(:term)) > 0
      OR instr(upper(j.program_name), upper(:term)) > 0
      OR instr(upper(p.program_action), upper(:term)) > 0
    ) ORDER BY j.job_name, j.job_subname`;
  return { sql, binds };
}
