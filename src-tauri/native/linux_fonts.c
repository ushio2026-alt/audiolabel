#include <pango/pangocairo.h>
int al_font_families(void *context, void (*add)(void *, const char *, int)) {
    PangoFontMap *map = pango_cairo_font_map_new();
    if (!map) return 0;
    PangoFontFamily **families = NULL;
    int count = 0;
    pango_font_map_list_families(map, &families, &count);
    for (int i = 0; i < count; i++)
        add(context, pango_font_family_get_name(families[i]), pango_font_family_is_monospace(families[i]));
    g_free(families);
    g_object_unref(map);
    return count > 0;
}
