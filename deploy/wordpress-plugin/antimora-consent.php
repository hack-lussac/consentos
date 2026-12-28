<?php
/**
 * Plugin Name: ANTIMORA Consent
 * Description: Adds the ANTIMORA cookie consent banner to your WordPress site. Paste your website's loader address once; the banner, the holding back of trackers and the records of consent are handled by ANTIMORA.
 * Version: 1.1.0
 * Requires at least: 5.8
 * Requires PHP: 7.4
 * License: GPLv2 or later
 * Text Domain: antimora-consent
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const ANTIMORA_OPTION = 'antimora_loader_url';

/**
 * Tells the WP Consent API plugin that this plugin follows it. The visitor's choices are passed on
 * (from the loader, in the browser), so plugins such as Google Site Kit and WooCommerce can respect them.
 */
$antimora_plugin = plugin_basename( __FILE__ );
add_filter( "wp_consent_api_registered_{$antimora_plugin}", '__return_true' );

/**
 * A loader address looks like https://api.example.com/public/v1/c/<key>.js
 * Nothing else is accepted, so a typo or a pasted <script> tag can never end up in the page.
 */
function antimora_clean_loader_url( $value ) {
	$value = trim( (string) $value );
	if ( preg_match( '/src=["\']([^"\']+)["\']/', $value, $m ) ) {
		$value = $m[1]; // the whole <script src="..."> tag was pasted: keep only the address
	}
	$ok = preg_match( '#^https://[A-Za-z0-9.-]+(:\d+)?/public/v1/c/[A-Za-z0-9_-]+\.js$#', $value )
		|| preg_match( '#^http://(localhost|127\.0\.0\.1)(:\d+)?/public/v1/c/[A-Za-z0-9_-]+\.js$#', $value );
	return $ok ? $value : '';
}

function antimora_sanitize_option( $value ) {
	$clean = antimora_clean_loader_url( $value );
	if ( '' === $clean && '' !== trim( (string) $value ) && function_exists( 'add_settings_error' ) ) {
		add_settings_error( ANTIMORA_OPTION, 'antimora_bad_url', 'That is not a loader address. Copy it from ANTIMORA, under Websites. It ends in .js.', 'error' );
		return (string) get_option( ANTIMORA_OPTION, '' );
	}
	return $clean;
}

/** The loader goes in first, before every other script, so trackers can be held back until the visitor agrees. */
function antimora_print_loader() {
	if ( is_admin() || ( function_exists( 'is_feed' ) && is_feed() ) ) {
		return;
	}
	$url = antimora_clean_loader_url( get_option( ANTIMORA_OPTION, '' ) );
	if ( '' === $url ) {
		return;
	}
	echo '<script src="' . esc_url( $url ) . '"></script>' . "\n";
}
add_action( 'wp_head', 'antimora_print_loader', 0 );

/** [antimora_cookie_policy] lists the cookies your site uses. Put it on your cookie policy page. */
function antimora_shortcode_policy() {
	return '<div data-consentos-cookie-policy></div>';
}
add_shortcode( 'antimora_cookie_policy', 'antimora_shortcode_policy' );

/** [antimora_cookie_settings text="Cookie settings"] is a link that reopens the choices. Handy in a footer. */
function antimora_shortcode_settings( $atts ) {
	$atts = shortcode_atts( array( 'text' => 'Cookie settings' ), $atts, 'antimora_cookie_settings' );
	return '<a href="#" data-consentos-open>' . esc_html( $atts['text'] ) . '</a>';
}
add_shortcode( 'antimora_cookie_settings', 'antimora_shortcode_settings' );

function antimora_register_settings() {
	register_setting( 'antimora_group', ANTIMORA_OPTION, array( 'type' => 'string', 'sanitize_callback' => 'antimora_sanitize_option', 'default' => '' ) );
}
add_action( 'admin_init', 'antimora_register_settings' );

function antimora_menu() {
	add_options_page( 'ANTIMORA Consent', 'ANTIMORA Consent', 'manage_options', 'antimora-consent', 'antimora_settings_page' );
}
add_action( 'admin_menu', 'antimora_menu' );

function antimora_settings_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$url = (string) get_option( ANTIMORA_OPTION, '' );
	?>
	<div class="wrap">
		<h1>ANTIMORA Consent</h1>
		<p>In ANTIMORA, open <strong>Websites</strong>, choose your website and copy its <strong>loader address</strong> (it ends in <code>.js</code>). Paste it here. That is all: the banner appears on every page.</p>
		<form method="post" action="options.php">
			<?php settings_fields( 'antimora_group' ); ?>
			<table class="form-table" role="presentation">
				<tr>
					<th scope="row"><label for="antimora_loader_url">Loader address</label></th>
					<td>
						<input type="url" id="antimora_loader_url" name="<?php echo esc_attr( ANTIMORA_OPTION ); ?>" value="<?php echo esc_attr( $url ); ?>" class="regular-text code" placeholder="https://.../public/v1/c/your-key.js" />
						<p class="description">
							<?php echo '' === $url ? 'Not set: no banner is shown yet.' : 'Set: the banner is added to every page of your site.'; ?>
						</p>
					</td>
				</tr>
			</table>
			<?php submit_button(); ?>
		</form>
		<h2>Two shortcodes</h2>
		<p><code>[antimora_cookie_policy]</code> lists your cookies. Put it on your cookie policy page.<br />
		<code>[antimora_cookie_settings text="Cookie settings"]</code> adds a link that reopens the choices. Put it in your footer.</p>
		<h2>Check it works</h2>
		<p>Open your site in a private window. The banner should appear. In ANTIMORA, the website shows as installed within a few minutes. If you use a caching plugin, clear its cache after saving.</p>
	</div>
	<?php
}

function antimora_settings_link( $links ) {
	array_unshift( $links, '<a href="options-general.php?page=antimora-consent">Settings</a>' );
	return $links;
}
add_filter( 'plugin_action_links_' . plugin_basename( __FILE__ ), 'antimora_settings_link' );
