package global.umma.pay;
import android.app.Notification;
import android.content.*;
import android.os.*;
import android.service.notification.*;
import org.json.JSONObject;
import java.security.MessageDigest;
public class BankListener extends NotificationListenerService {
 private static final Handler MAIN = new Handler(Looper.getMainLooper());
 private static final long[] REBIND_DELAYS_MS = {0, 2_000, 8_000, 20_000};
 private static volatile BankListener active;
 private static Runnable pendingRebind;

 static boolean connected(){return active!=null;}

 static void recover(Context context){
  Context app = context.getApplicationContext();
  MAIN.post(() -> {
   if (!Startup.accessGranted(app)) {
    cancelRebind();
    recoveryStatus(app, "Включите доступ к уведомлениям в настройках Android.");
   } else if (active != null) {
    active.scanVisible();
   } else if (pendingRebind == null) {
    scheduleRebind(app, 0);
   }
  });
 }

 private static void scheduleRebind(Context app, int attempt) {
  pendingRebind = () -> {
   pendingRebind = null;
   if (active != null || !Startup.accessGranted(app)) return;
   if (attempt == REBIND_DELAYS_MS.length) {
    recoveryStatus(app, "Android не подключил службу после повторных попыток.");
    return;
   }
   recoveryStatus(app, "Запрос подключения " + (attempt + 1) + " из " + REBIND_DELAYS_MS.length);
   try {
    requestRebind(new ComponentName(app, BankListener.class));
   } catch (RuntimeException error) {
    recoveryStatus(app, "Ошибка запроса подключения: " + error.getClass().getSimpleName());
   }
   if (active == null) scheduleRebind(app, attempt + 1);
  };
  MAIN.postDelayed(pendingRebind, attempt < REBIND_DELAYS_MS.length ? REBIND_DELAYS_MS[attempt] : 8_000);
 }

 private static void cancelRebind() {
  if (pendingRebind == null) return;
  MAIN.removeCallbacks(pendingRebind);
  pendingRebind = null;
 }

 private static void recoveryStatus(Context context, String message) {
  context.getSharedPreferences("state", MODE_PRIVATE).edit()
    .putString("listener_recovery", message)
    .putLong("listener_recovery_at", System.currentTimeMillis()).apply();
 }

 @Override public void onListenerConnected(){
  active=this;
  cancelRebind();
  recoveryStatus(this, "Android подключил службу.");
  scanVisible();
  UploadJob.sendNow(this);
 }

 @Override public void onListenerDisconnected(){
  if (active != null && active != this) return;
  active=null;
  recoveryStatus(this, "Android отключил службу. Восстанавливаем подключение.");
  recover(this);
 }

 @Override public void onDestroy(){
  if (active == this) {
   active = null;
   recoveryStatus(this, "Android остановил службу. Восстанавливаем подключение.");
   recover(this);
  }
  super.onDestroy();
 }

 @Override public void onNotificationPosted(StatusBarNotification notification){
  if (active == this) capture(notification);
 }
 private void scanVisible(){
  try{StatusBarNotification[] visible=getActiveNotifications();int seen=0,accepted=0;
   if(visible!=null)for(StatusBarNotification notification:visible){if("com.VCB".equals(notification.getPackageName()))seen++;if(capture(notification))accepted++;}
   getSharedPreferences("state",0).edit().putLong("last_scan_at",System.currentTimeMillis()).putInt("visible_vcb",seen).putInt("matching_vcb",accepted).apply();
  }catch(RuntimeException error){
   recoveryStatus(this, "Ошибка перечитывания: " + error.getClass().getSimpleName());
  }
 }
 private boolean capture(StatusBarNotification s){
  if(s==null||!"com.VCB".equals(s.getPackageName())||(s.getNotification().flags&Notification.FLAG_GROUP_SUMMARY)!=0)return false;
  try{
   android.content.SharedPreferences state=getSharedPreferences("state",0);
   state.edit().putLong("last_vcb_at",System.currentTimeMillis()).apply();
   if(!state.getBoolean("paired",false))return false;
   if(!NotificationText.recent(s.getPostTime(),System.currentTimeMillis()))return false;
   Bundle b=s.getNotification().extras;
   String full=NotificationText.clean(b.getCharSequence(Notification.EXTRA_TITLE))+"\n"+NotificationText.choose(b.getCharSequence(Notification.EXTRA_BIG_TEXT),b.getCharSequence(Notification.EXTRA_TEXT),b.getCharSequenceArray(Notification.EXTRA_TEXT_LINES));
   if(!NotificationText.allowed(full)){state.edit().putString("capture","Уведомление VCB пропущено: нет UMMA, есть OTP или слишком длинный текст").apply();return false;}
   byte[] digest=MessageDigest.getInstance("SHA-256").digest((s.getKey()+"|"+s.getPostTime()+"|"+full).getBytes("UTF-8"));StringBuilder id=new StringBuilder();for(byte x:digest)id.append(String.format("%02x",x&255));
   JSONObject body=new JSONObject().put("packageName","com.VCB").put("text",full).put("postedAt",s.getPostTime()).put("eventKey",id.toString());
   try(Queue q=new Queue(this)){if(!q.put(id.toString(),body))return true;}
   state.edit().putLong("last_capture_at",System.currentTimeMillis()).putString("capture","Уведомление UMMA найдено, поставлено в очередь").apply();
   UploadJob.sendNow(this);return true;
  }catch(Exception e){UploadJob.status(this,"Ошибка обработки уведомления: "+e.getMessage());return false;}
 }
}
