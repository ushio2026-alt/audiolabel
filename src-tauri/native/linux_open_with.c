#include <gtk/gtk.h>
#include <string.h>

typedef void (*AppVisitor)(void *, const char *, const char *, const unsigned char *, size_t, int);

static void report_app(GAppInfo *app, GAppInfo *preferred, AppVisitor visit, void *context) {
    const char *id = g_app_info_get_id(app);
    if (!id) return;
    GIcon *icon = g_app_info_get_icon(app);
    g_autoptr(GtkIconInfo) info = icon ? gtk_icon_theme_lookup_by_gicon(gtk_icon_theme_get_default(), icon, 32, GTK_ICON_LOOKUP_FORCE_SIZE) : NULL;
    g_autoptr(GdkPixbuf) image = info ? gtk_icon_info_load_icon(info, NULL) : NULL;
    g_autofree gchar *png = NULL;
    gsize length = 0;
    if (image) gdk_pixbuf_save_to_buffer(image, &png, &length, "png", NULL, NULL);
    visit(context, id, g_app_info_get_display_name(app), (unsigned char *)png, length, preferred && g_app_info_equal(app, preferred));
}

// Return an owned error string on failure. GTK operations run on the Tauri main thread.
char *al_linux_applications(const char *path, const char *selected, int choose, AppVisitor visit, void *context) {
    g_autoptr(GFile) file = g_file_new_for_path(path);
    g_autoptr(GFileInfo) info = NULL;
    g_autoptr(GError) error = NULL;
    g_autoptr(GAppInfo) target = NULL;
    if (choose) {
        GtkWidget *picker = gtk_app_chooser_dialog_new(NULL, GTK_DIALOG_MODAL, file);
        if (gtk_dialog_run(GTK_DIALOG(picker)) == GTK_RESPONSE_OK)
            target = gtk_app_chooser_get_app_info(GTK_APP_CHOOSER(picker));
        gtk_widget_destroy(picker);
        if (!target) return NULL;
    } else {
        info = g_file_query_info(file, G_FILE_ATTRIBUTE_STANDARD_CONTENT_TYPE, G_FILE_QUERY_INFO_NONE, NULL, &error);
        if (!info) return g_strdup(error->message);
        const char *type = g_file_info_get_content_type(info);
        if (!type) return g_strdup("Unknown file type");
        g_autoptr(GAppInfo) preferred = g_app_info_get_default_for_type(type, FALSE);
        GList *apps = g_app_info_get_all_for_type(type);
        guint shown = 0;
        for (GList *node = apps; node && shown < 64; node = node->next) {
            GAppInfo *app = node->data;
            const char *id = g_app_info_get_id(app);
            if (!id) continue;
            ++shown;
            if (!selected) report_app(app, preferred, visit, context);
            else if (!strcmp(id, selected)) { target = g_object_ref(app); break; }
        }
        g_list_free_full(apps, g_object_unref);
        if (!selected) return NULL;
        if (!target) return g_strdup("Application is no longer associated with this file");
    }
    GList files = {file, NULL, NULL};
    if (!g_app_info_launch(target, &files, NULL, &error)) return g_strdup(error->message);
    return NULL;
}
void al_linux_free(char *message) { g_free(message); }
