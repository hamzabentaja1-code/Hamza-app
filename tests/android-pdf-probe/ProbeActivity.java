package org.hamza.qapdfprobe;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.Bundle;
import android.os.Process;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/** CI-only independent receiver: verify actual content access and a nonblank rendered page. */
public final class ProbeActivity extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int statusInset = (int) (40 * getResources().getDisplayMetrics().density);
        root.setPadding(0, statusInset, 0, 0);
        TextView status = new TextView(this);
        status.setTextSize(20);
        root.addView(status);
        setContentView(root);
        try {
            Intent delivery = getIntent();
            Uri uri = delivery.getData();
            if (!Intent.ACTION_VIEW.equals(delivery.getAction()) ||
                !"application/pdf".equals(delivery.getType()) ||
                uri == null || !"content".equals(uri.getScheme()) ||
                checkUriPermission(uri, Process.myPid(), Process.myUid(),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED ||
                checkUriPermission(uri, Process.myPid(), Process.myUid(),
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == PackageManager.PERMISSION_GRANTED) {
                status.setText("QA PDF probe: expected read-only grant");
                return;
            }
            // PdfRenderer takes ownership of the read-only descriptor.
            try (PdfRenderer pdf = new PdfRenderer(getContentResolver().openFileDescriptor(uri, "r"))) {
                if (pdf.getPageCount() != 1) {
                    status.setText("QA PDF probe: expected one page");
                    return;
                }
                try (PdfRenderer.Page page = pdf.openPage(0)) {
                    int height = Math.max(1, 300 * page.getHeight() / page.getWidth());
                    Bitmap image = Bitmap.createBitmap(300, height, Bitmap.Config.ARGB_8888);
                    image.eraseColor(Color.WHITE);
                    page.render(image, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                    boolean ink = false;
                    for (int y = 0; y < height && !ink; y += 2) {
                        for (int x = 0; x < 300 && !ink; x += 2) {
                            int c = image.getPixel(x, y);
                            ink = Color.red(c) < 170 && Color.green(c) < 170 && Color.blue(c) < 170;
                        }
                    }
                    status.setText(ink ? "QA PDF probe: one readable page" : "QA PDF probe: blank page");
                    ImageView preview = new ImageView(this);
                    preview.setImageBitmap(image);
                    root.addView(preview, new LinearLayout.LayoutParams(-1, 0, 1));
                }
            }
        } catch (Exception error) {
            // Synthetic only: never print URI, file contents, or a stack trace.
            status.setText("QA PDF probe: " + error.getClass().getSimpleName());
        }
    }
}
