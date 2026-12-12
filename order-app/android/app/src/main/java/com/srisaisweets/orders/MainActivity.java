package com.srisaisweets.orders;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.Comparator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private WebView webView;
    private final ExecutorService pdfExecutor = Executors.newSingleThreadExecutor();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            Window window = getWindow();
            window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            window.setStatusBarColor(Color.parseColor("#1B2358"));
        }

        webView = new WebView(this);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(false);

        webView.addJavascriptInterface(new PdfBridge(), "AndroidBridge");
        webView.setWebViewClient(new WebViewClient());
        webView.setWebChromeClient(new WebChromeClient());
        webView.loadUrl("file:///android_asset/www/index.html");
    }

    @Override
    protected void onDestroy() {
        pdfExecutor.shutdownNow();
        super.onDestroy();
    }

    private byte[] decodePdfBase64(String base64Data) {
        String cleanBase64 = base64Data == null ? "" : base64Data.trim();
        int commaIdx = cleanBase64.indexOf(",");
        if (commaIdx >= 0) {
            cleanBase64 = cleanBase64.substring(commaIdx + 1);
        }
        return Base64.decode(cleanBase64, Base64.DEFAULT);
    }

    private String sanitizeFileName(String fileName) {
        if (fileName == null || fileName.trim().isEmpty()) {
            return "OrderCopy.pdf";
        }
        String safe = fileName.replaceAll("[^a-zA-Z0-9._-]", "_");
        return safe.toLowerCase().endsWith(".pdf") ? safe : safe + ".pdf";
    }

    private void pruneOldSharedPdfs(File shareDir) {
        try {
            File[] files = shareDir.listFiles();
            if (files == null || files.length <= 20) return;
            Arrays.sort(files, Comparator.comparingLong(File::lastModified));
            for (int i = 0; i < files.length - 15; i++) {
                //noinspection ResultOfMethodCallIgnored
                files[i].delete();
            }
        } catch (Throwable ignored) {
        }
    }

    private File writeSharedPdfFile(byte[] pdfBytes, String safeName) throws Exception {
        File shareDir = new File(getCacheDir(), "shared");
        if (!shareDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            shareDir.mkdirs();
        }
        pruneOldSharedPdfs(shareDir);
        File outFile = new File(shareDir, safeName);
        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            fos.write(pdfBytes);
            fos.flush();
        }
        return outFile;
    }

    private class PdfBridge {
        @JavascriptInterface
        public boolean isAndroid() {
            return true;
        }

        @JavascriptInterface
        public void savePdf(final String base64Data, final String fileName) {
            pdfExecutor.execute(() -> {
                try {
                    byte[] pdfBytes = decodePdfBase64(base64Data);
                    String safeName = sanitizeFileName(fileName);

                    Uri savedUri = null;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        ContentValues values = new ContentValues();
                        values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                        values.put(MediaStore.Downloads.MIME_TYPE, "application/pdf");
                        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/SriSaiOrders");
                        values.put(MediaStore.Downloads.IS_PENDING, 1);

                        savedUri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                        if (savedUri != null) {
                            try (OutputStream out = getContentResolver().openOutputStream(savedUri)) {
                                if (out != null) {
                                    out.write(pdfBytes);
                                    out.flush();
                                }
                            } finally {
                                ContentValues doneValues = new ContentValues();
                                doneValues.put(MediaStore.Downloads.IS_PENDING, 0);
                                getContentResolver().update(savedUri, doneValues, null, null);
                            }
                        }
                    } else {
                        writeSharedPdfFile(pdfBytes, safeName);
                        savedUri = Uri.parse("content://" + PdfShareProvider.AUTHORITY + "/" + Uri.encode(safeName));
                    }

                    final Uri openUri = savedUri;
                    final String msgName = safeName;
                    runOnUiThread(() -> {
                        if (isFinishing() || isDestroyed()) return;
                        Toast.makeText(MainActivity.this, "PDF saved to Downloads: " + msgName, Toast.LENGTH_LONG).show();
                        if (openUri != null) {
                            try {
                                Intent intent = new Intent(Intent.ACTION_VIEW);
                                intent.setDataAndType(openUri, "application/pdf");
                                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                                if (intent.resolveActivity(getPackageManager()) != null) {
                                    startActivity(intent);
                                }
                            } catch (Throwable ignored) {
                                // File is saved in Downloads even if no PDF viewer opens
                            }
                        }
                    });
                } catch (Throwable t) {
                    final String errMsg = t.getMessage() != null ? t.getMessage() : "Unable to save PDF";
                    runOnUiThread(() -> {
                        if (!isFinishing() && !isDestroyed()) {
                            Toast.makeText(MainActivity.this, "PDF save failed: " + errMsg, Toast.LENGTH_LONG).show();
                        }
                    });
                }
            });
        }

        @JavascriptInterface
        public void sharePdf(final String base64Data, final String fileName, final String shareText) {
            pdfExecutor.execute(() -> {
                try {
                    byte[] pdfBytes = decodePdfBase64(base64Data);
                    String safeName = sanitizeFileName(fileName);
                    writeSharedPdfFile(pdfBytes, safeName);

                    final Uri contentUri = Uri.parse("content://" + PdfShareProvider.AUTHORITY + "/" + Uri.encode(safeName));
                    final String textBody = (shareText == null || shareText.trim().isEmpty()) ? safeName : shareText;

                    runOnUiThread(() -> {
                        if (isFinishing() || isDestroyed()) return;
                        try {
                            Intent shareIntent = new Intent(Intent.ACTION_SEND);
                            shareIntent.setType("application/pdf");
                            shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                            shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeName);
                            shareIntent.putExtra(Intent.EXTRA_TEXT, textBody);
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN) {
                                shareIntent.setClipData(ClipData.newRawUri(safeName, contentUri));
                            }
                            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                            Intent chooser = Intent.createChooser(shareIntent, "Share PDF via");
                            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            startActivity(chooser);
                        } catch (Throwable ex) {
                            Toast.makeText(MainActivity.this, "Unable to open share sheet: " + ex.getMessage(), Toast.LENGTH_LONG).show();
                        }
                    });
                } catch (Throwable t) {
                    final String errMsg = t.getMessage() != null ? t.getMessage() : "Unable to prepare PDF";
                    runOnUiThread(() -> {
                        if (!isFinishing() && !isDestroyed()) {
                            Toast.makeText(MainActivity.this, "Share failed: " + errMsg, Toast.LENGTH_LONG).show();
                        }
                    });
                }
            });
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
