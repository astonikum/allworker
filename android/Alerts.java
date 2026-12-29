package io.github.astonikum.allworker;

import android.app.*;
import android.app.job.*;
import android.content.*;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

public final class Alerts extends JobService {
    private static final String CHANNEL = "tasks";
    private static final int ID = 4310;
    private volatile boolean stopped;

    static boolean enabled(Context context) {
        return context.getSystemService(NotificationManager.class).areNotificationsEnabled()
            && context.getSystemService(JobScheduler.class).getPendingJob(ID) != null;
    }

    static void enable(Context context) {
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(CHANNEL,"Задачи",NotificationManager.IMPORTANCE_DEFAULT));
        Server.prefs(context).edit().putLong("after",System.currentTimeMillis()).apply();
        context.getSystemService(JobScheduler.class).schedule(
            new JobInfo.Builder(ID,new ComponentName(context,Alerts.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true).setPeriodic(15 * 60 * 1000L).build());
    }

    static void disable(Context context) {
        context.getSystemService(JobScheduler.class).cancel(ID);
        context.getSystemService(NotificationManager.class).cancelAll();
    }

    @Override public boolean onStartJob(JobParameters params) {
        SharedPreferences prefs = Server.prefs(this);
        String address = prefs.getString("address","");
        String cookie = address.isEmpty() ? null : Server.cookie(address);
        if (cookie == null || !enabled(this)) {
            disable(this);
            return false;
        }
        stopped = false;
        new Thread(() -> {
            boolean retry = false;
            try {
                JSONObject result = Server.signals(address,cookie,prefs.getLong("after",System.currentTimeMillis()));
                if (stopped || !cookie.equals(Server.cookie(address))) return;
                if (result == null) { disable(this); return; }
                JSONArray events = result.getJSONArray("events");
                for (int i=0; i<events.length() && !stopped; i++) show(events.getJSONObject(i));
                if (!stopped) prefs.edit().putLong("after",result.getLong("now")).apply();
            } catch (Exception ex) { retry = true; }
            finally { if (!stopped) jobFinished(params,retry); }
        }).start();
        return true;
    }

    private void show(JSONObject event) throws Exception {
        String task = UUID.fromString(event.getString("task")).toString();
        String status = event.getString("status");
        String title = status.equals("done") ? "Задача завершена" :
                       status.equals("question") ? "Нужен ответ" : "Ошибка задачи";
        Intent open = new Intent(this,MainActivity.class).putExtra("task",task)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap = PendingIntent.getActivity(this,task.hashCode(),open,
            PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification = new Notification.Builder(this,CHANNEL)
            .setSmallIcon(R.drawable.mono).setContentTitle(title).setContentText(event.getString("project"))
            .setWhen(event.getLong("at")).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setAutoCancel(true).setContentIntent(tap).build();
        getSystemService(NotificationManager.class).notify(task,ID,notification);
    }

    @Override public boolean onStopJob(JobParameters params) { stopped=true; return true; }
}
