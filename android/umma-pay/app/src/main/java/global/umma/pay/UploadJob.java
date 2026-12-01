package global.umma.pay;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONObject;
import java.util.concurrent.atomic.AtomicBoolean;

public class UploadJob extends JobService {
 private static final int UPLOAD_ID = 13;
 private static final int RECOVERY_ID = 14;
 private static final AtomicBoolean sending = new AtomicBoolean();
 private final Handler main = new Handler(Looper.getMainLooper());
 private JobParameters runningUpload;

 static void schedule(Context context) {
  JobScheduler scheduler = context.getSystemService(JobScheduler.class);
  if (scheduler.getPendingJob(UPLOAD_ID) != null) return;
  JobInfo job = new JobInfo.Builder(UPLOAD_ID, new ComponentName(context, UploadJob.class))
    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
    .setBackoffCriteria(30_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
    .setPersisted(true)
    .build();
  if (scheduler.schedule(job) != JobScheduler.RESULT_SUCCESS)
   status(context, "Android не запланировал отправку. Откройте UMMA Pay для восстановления.");
 }

 static void scheduleRecovery(Context context) {
  JobScheduler scheduler = context.getSystemService(JobScheduler.class);
  if (scheduler.getPendingJob(RECOVERY_ID) != null) return;
  JobInfo job = new JobInfo.Builder(RECOVERY_ID, new ComponentName(context, UploadJob.class))
    .setPeriodic(JobInfo.getMinPeriodMillis())
    .setPersisted(true)
    .build();
  scheduler.schedule(job);
 }

 static void sendNow(Context context) {
  Context app = context.getApplicationContext();
  schedule(app);
  if (!sending.compareAndSet(false, true)) return;
  new Thread(() -> {
   try { upload(app); }
   finally { sending.set(false); }
  }, "umma-instant-upload").start();
 }

 private static boolean upload(Context context) {
  try (Queue queue = new Queue(context)) {
   if (queue.count() == 0) return false;
   String token = Vault.get(context);
   if (token == null) {
    status(context, "В очереди есть платежи. Восстановите подключение телефона.");
    return false;
   }
   for (int sent = 0; sent < 50 && !Thread.currentThread().isInterrupted(); sent++) {
    String[] row = queue.next();
    if (row == null) return false;
    JSONObject result = Api.post(new JSONObject(row[1]), token);
    queue.remove(row[0]);
    status(context, "confirmed".equals(result.optString("state"))
      ? "Оплачено: заказ №" + result.optString("orderNumber")
      : "Нужна проверка: " + result.optString("reason", "уведомление принято"));
   }
   return queue.count() > 0;
  } catch (Exception error) {
   status(context, "Не удалось отправить платежи. UMMA Pay повторит отправку.");
   return true;
  }
 }

 static void status(Context context, String value) {
  context.getSharedPreferences("state", MODE_PRIVATE).edit().putString("last", value).apply();
 }

 private Thread uploadThread;

 @Override public boolean onStartJob(JobParameters parameters) {
  if (parameters.getJobId() == RECOVERY_ID) {
   Startup.recover(this);
   return false;
  }
  runningUpload = parameters;
  uploadThread = new Thread(() -> {
   boolean retry = true;
   if (sending.compareAndSet(false, true)) {
    try { retry = upload(this); }
    finally { sending.set(false); }
   }
   boolean reschedule = retry;
   main.post(() -> {
    if (runningUpload != parameters) return;
    runningUpload = null;
    uploadThread = null;
    jobFinished(parameters, reschedule);
   });
  }, "umma-upload-retry");
  uploadThread.start();
  return true;
 }

 @Override public boolean onStopJob(JobParameters parameters) {
  if (runningUpload != null && runningUpload.getJobId() == parameters.getJobId()) {
   runningUpload = null;
   uploadThread.interrupt();
   uploadThread = null;
  }
  return parameters.getJobId() == UPLOAD_ID;
 }
}
