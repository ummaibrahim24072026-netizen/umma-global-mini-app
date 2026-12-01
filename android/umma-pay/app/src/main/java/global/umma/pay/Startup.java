package global.umma.pay;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;

public class Startup extends BroadcastReceiver {
 @Override public void onReceive(Context context, Intent intent) {
  recover(context);
 }

 static void recover(Context context) {
  if (!context.getSharedPreferences("state", Context.MODE_PRIVATE).getBoolean("paired", false)) return;
  UploadJob.scheduleRecovery(context);
  UploadJob.schedule(context);
  if (accessGranted(context)) {
   BankListener.recover(context);
  }
 }

 static boolean accessGranted(Context context) {
  ComponentName listener = new ComponentName(context, BankListener.class);
  if (Build.VERSION.SDK_INT >= 27) {
   return context.getSystemService(NotificationManager.class).isNotificationListenerAccessGranted(listener);
  }
  String enabled = Settings.Secure.getString(context.getContentResolver(), "enabled_notification_listeners");
  if (enabled == null) return false;
  for (String name : enabled.split(":")) {
   if (listener.equals(ComponentName.unflattenFromString(name))) return true;
  }
  return false;
 }
}
