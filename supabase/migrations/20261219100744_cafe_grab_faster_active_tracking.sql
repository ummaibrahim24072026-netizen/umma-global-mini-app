-- Poll active Grab jobs twice per minute; existing job predicate prevents idle API calls.
select cron.alter_job(jobid, schedule := '30 seconds')
from cron.job where jobname = 'umma-cafe-grab-dispatch' and schedule = '* * * * *';
