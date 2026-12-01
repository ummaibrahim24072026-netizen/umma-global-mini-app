package global.umma.pay;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.database.sqlite.SQLiteStatement;
import org.json.JSONObject;

final class Queue extends SQLiteOpenHelper {
 Queue(Context context) { super(context, "notifications.db", null, 2); }

 @Override public void onCreate(SQLiteDatabase db) {
  db.execSQL("CREATE TABLE queue(id TEXT PRIMARY KEY,body TEXT NOT NULL)");
  createAcknowledgedTable(db);
 }

 @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
  if (oldVersion < 2) createAcknowledgedTable(db);
 }

 private static void createAcknowledgedTable(SQLiteDatabase db) {
  db.execSQL("CREATE TABLE acknowledged(id TEXT PRIMARY KEY,acknowledged_at INTEGER NOT NULL)");
 }

 boolean put(String id, JSONObject body) {
  try (SQLiteStatement statement = getWritableDatabase().compileStatement(
    "INSERT OR IGNORE INTO queue(id,body) SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM acknowledged WHERE id=?)")) {
   statement.bindString(1, id);
   statement.bindString(2, body.toString());
   statement.bindString(3, id);
   return statement.executeInsert() != -1;
  }
 }

 String[] next() {
  try (Cursor cursor = getReadableDatabase().rawQuery("SELECT id,body FROM queue ORDER BY rowid LIMIT 1", null)) {
   return cursor.moveToFirst() ? new String[]{cursor.getString(0), cursor.getString(1)} : null;
  }
 }

 void remove(String id) {
  SQLiteDatabase db = getWritableDatabase();
  long now = System.currentTimeMillis();
  db.beginTransaction();
  try {
   ContentValues receipt = new ContentValues();
   receipt.put("id", id);
   receipt.put("acknowledged_at", now);
   db.insertWithOnConflict("acknowledged", null, receipt, SQLiteDatabase.CONFLICT_REPLACE);
   db.delete("queue", "id=?", new String[]{id});
   db.delete("acknowledged", "acknowledged_at<?", new String[]{Long.toString(now - 2 * 86_400_000L)});
   db.setTransactionSuccessful();
  } finally { db.endTransaction(); }
 }

 int count() {
  try (Cursor cursor = getReadableDatabase().rawQuery("SELECT count(*) FROM queue", null)) {
   cursor.moveToFirst();
   return cursor.getInt(0);
  }
 }
}
