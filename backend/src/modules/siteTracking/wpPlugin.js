// backend/src/modules/siteTracking/wpPlugin.js
// The WordPress plugin, filled in with one website's key and the script
// address, packed as a .zip WordPress can install (Plugins → Add New → Upload).

import { zipFiles } from './zip.js';

const PLUGIN_VERSION = '1.0.0';

function phpString(v) {
  return `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

export function wordpressPluginPhp({ siteKey, scriptUrl, siteName }) {
  return `<?php
/**
 * Plugin Name: Missive SEO Tracking
 * Description: Sends visits, engaged time, scroll depth, clicks, forms, calls, downloads, site search, errors, page speed and WooCommerce sales to Missive SEO Intelligence${siteName ? ` (${String(siteName).replace(/\*\//g, '')})` : ''}. No cookies, no IP addresses stored.
 * Version: ${PLUGIN_VERSION}
 * Author: Missive Digital
 * Requires at least: 5.0
 * Requires PHP: 7.2
 * License: GPLv2 or later
 */

if (!defined('ABSPATH')) {
    exit;
}

define('MISSIVE_TRACK_DEFAULT_KEY', ${phpString(siteKey)});
define('MISSIVE_TRACK_DEFAULT_SRC', ${phpString(scriptUrl)});

function missive_track_option($name, $default) {
    $value = get_option('missive_track_' . $name, null);
    return ($value === null || $value === false || $value === '') ? $default : $value;
}

/* ── Settings → Missive Tracking ─────────────────────────────────────── */
add_action('admin_menu', function () {
    add_options_page('Missive Tracking', 'Missive Tracking', 'manage_options', 'missive-tracking', 'missive_track_settings_page');
});

add_action('admin_init', function () {
    register_setting('missive_track', 'missive_track_key', array('sanitize_callback' => 'sanitize_text_field'));
    register_setting('missive_track', 'missive_track_src', array('sanitize_callback' => 'esc_url_raw'));
    register_setting('missive_track', 'missive_track_staff', array('sanitize_callback' => 'absint'));
    register_setting('missive_track', 'missive_track_consent', array('sanitize_callback' => 'absint'));
    register_setting('missive_track', 'missive_track_dnt', array('sanitize_callback' => 'absint'));
});

function missive_track_settings_page() {
    if (!current_user_can('manage_options')) {
        return;
    }
    ?>
    <div class="wrap">
        <h1>Missive SEO Tracking</h1>
        <p>This site sends its visits to Missive SEO Intelligence. The key and address below were filled in for you.</p>
        <form method="post" action="options.php">
            <?php settings_fields('missive_track'); ?>
            <table class="form-table" role="presentation">
                <tr>
                    <th scope="row"><label for="missive_track_key">Site key</label></th>
                    <td><input name="missive_track_key" id="missive_track_key" type="text" class="regular-text" value="<?php echo esc_attr(missive_track_option('key', MISSIVE_TRACK_DEFAULT_KEY)); ?>"></td>
                </tr>
                <tr>
                    <th scope="row"><label for="missive_track_src">Script address</label></th>
                    <td><input name="missive_track_src" id="missive_track_src" type="url" class="large-text" value="<?php echo esc_attr(missive_track_option('src', MISSIVE_TRACK_DEFAULT_SRC)); ?>"></td>
                </tr>
                <tr>
                    <th scope="row">Your own visits</th>
                    <td><label><input name="missive_track_staff" type="checkbox" value="1" <?php checked(1, (int) get_option('missive_track_staff', 0)); ?>> Also count visits by logged-in editors and admins</label></td>
                </tr>
                <tr>
                    <th scope="row">Cookie banner</th>
                    <td>
                        <label><input name="missive_track_consent" type="checkbox" value="1" <?php checked(1, (int) get_option('missive_track_consent', 0)); ?>> Wait for consent</label>
                        <p class="description">When ticked, tracking starts only after your cookie banner calls <code>window.missiveTrackConsent()</code>.</p>
                    </td>
                </tr>
                <tr>
                    <th scope="row">Do Not Track</th>
                    <td><label><input name="missive_track_dnt" type="checkbox" value="1" <?php checked(1, (int) get_option('missive_track_dnt', 0)); ?>> Skip visitors whose browser sends "Do Not Track"</label></td>
                </tr>
            </table>
            <?php submit_button(); ?>
        </form>
        <h2>Custom events</h2>
        <p>Record anything else from your theme or plugins with JavaScript: <code>missiveTrack('Brochure request', { value: 1 });</code></p>
    </div>
    <?php
}

/* ── What the current page is (sent with each page view) ─────────────── */
function missive_track_page_meta() {
    $meta = array();
    if (is_front_page()) {
        $meta['type'] = 'home';
    } elseif (is_singular()) {
        $post = get_queried_object();
        $meta['type'] = get_post_type();
        if ($post && !empty($post->post_author)) {
            $meta['author'] = get_the_author_meta('display_name', $post->post_author);
        }
        $terms = array();
        foreach (array('category', 'product_cat') as $tax) {
            if (taxonomy_exists($tax)) {
                $list = get_the_terms($post, $tax);
                if (is_array($list)) {
                    foreach ($list as $term) {
                        $terms[] = $term->name;
                    }
                }
            }
        }
        if ($terms) {
            $meta['group'] = implode(', ', array_slice($terms, 0, 3));
        }
    } elseif (is_search()) {
        $meta['type'] = 'search';
    } elseif (is_category() || is_tag() || is_tax()) {
        $meta['type'] = 'archive';
        $term = get_queried_object();
        if ($term && !empty($term->name)) {
            $meta['group'] = $term->name;
        }
    } elseif (is_404()) {
        $meta['type'] = '404';
    } elseif (is_archive() || is_home()) {
        $meta['type'] = 'archive';
    }
    return $meta;
}

/* ── The script ─────────────────────────────────────────────────────── */
add_action('wp_head', function () {
    if (is_admin() || (function_exists('wp_is_json_request') && wp_is_json_request())) {
        return;
    }
    if (is_user_logged_in() && current_user_can('edit_posts') && !(int) get_option('missive_track_staff', 0)) {
        return;
    }
    $key = missive_track_option('key', MISSIVE_TRACK_DEFAULT_KEY);
    $src = missive_track_option('src', MISSIVE_TRACK_DEFAULT_SRC);
    if (!$key || !$src) {
        return;
    }
    echo "<script>window.missiveTrackMeta = " . wp_json_encode(missive_track_page_meta()) . ";</script>\\n";
    printf(
        '<script defer src="%s" data-key="%s"%s%s></script>' . "\\n",
        esc_url($src),
        esc_attr($key),
        (int) get_option('missive_track_consent', 0) ? ' data-consent="wait"' : '',
        (int) get_option('missive_track_dnt', 0) ? ' data-respect-dnt="true"' : ''
    );
}, 1);

/* ── WooCommerce: a completed order is recorded once, with its total ── */
add_action('woocommerce_thankyou', function ($order_id) {
    if (!$order_id || !function_exists('wc_get_order')) {
        return;
    }
    $order = wc_get_order($order_id);
    if (!$order || $order->get_meta('_missive_tracked')) {
        return;
    }
    $order->update_meta_data('_missive_tracked', 1);
    $order->save();
    $data = array(
        'label' => 'Order ' . $order->get_order_number(),
        'target' => $order->get_currency(),
        'value' => (float) $order->get_total(),
    );
    echo "<script>(window.missiveTrackQueue = window.missiveTrackQueue || []).push(['purchase', " . wp_json_encode($data) . "]);</script>\\n";
});
`;
}

export function wordpressPluginZip(opts) {
  return zipFiles([
    { name: 'missive-seo-tracking/missive-seo-tracking.php', data: wordpressPluginPhp(opts) },
    {
      name: 'missive-seo-tracking/readme.txt',
      data: `=== Missive SEO Tracking ===
Stable tag: ${PLUGIN_VERSION}

Sends this site's visits to Missive SEO Intelligence: page views, visitors, sessions, traffic sources (including AI assistants), engaged time, scroll depth, clicks, rage and dead clicks, form submissions, calls/emails/WhatsApp clicks, downloads, outbound links, site search, JavaScript errors, page speed (Core Web Vitals) and WooCommerce add-to-cart and purchases.

No cookies are set and no IP addresses are stored. Visitor and session ids are random and kept in the visitor's browser (local storage).

Settings → Missive Tracking holds the site key, the script address and privacy options.
`,
    },
  ]);
}
