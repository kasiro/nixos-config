# Hyprland configuration for home-manager
# Based on swrneko/dots-next
#
# Единственный источник конфига — ./hyprland/hyprland.lua (Lua API Hyprland 0.57).

{ pkgs, lib, ... }: {
  wayland.windowManager.hyprland = {
    enable = true;

    # Сам Hyprland ставит NixOS-модуль programs.hyprland (flake input hyprland),
    # пакет из nixpkgs здесь не нужен.
    package = null;

    # xdg-desktop-portal-hyprland регистрирует NixOS-модуль programs.hyprland —
    # повторное подключение даёт коллизию user-юнитов «File exists».
    portalPackage = null;

    configType = "lua";
    systemd.enable = true;
    xwayland.enable = true;

    # В этой ревизии home-manager нет опций extraLuaFiles/sourceFile/configFile,
    # поэтому содержимое репозиториевского Lua вставляется в генерируемый
    # ~/.config/hypr/hyprland.lua через extraConfig.
    extraConfig = lib.fileContents ./hyprland/hyprland.lua;

    # Плагины Hyprland
    # plugins = [
    #   # Плагины не требуются
    # ];
  };

  programs.noctalia = {
    enable = true;
    package = pkgs.noctalia;
    settings = {
      bar.default = {
        capsule_group = [
          {
            accordion = false;
            accordion_direction = "end";
            enabled = true;
            fill = "surface";
            id = "g1";
            members = [ "clock" "date" ];
            opacity = 1.0;
            padding = 6.0;
            radius = 16.0;
            widget_spacing = 7;
          }
        ];
        capsule_radius = 8;
        center = [ "group:g1" "bar" "wallpaper" "wallhaven" "screenshot" ];
        concave_edge_corners = false;
        end = [
          "keyboard_layout"
          "clipboard"
          "voulme"
          "tray"
          "sysmon"
          "bluetooth"
          "battery"
          "settings"
          "session"
          "control-center"
        ];
        margin_edge = 5;
        margin_ends = 7;
        padding = 10;
        scale = 1.0500000081956387;
      };
      config_version = 20;
      control_center = {
        calendar.show_events_card = false;
        media.show_visualizer = false;
        sidebar_section = "full";
        width = 800;
      };
      desktop_widgets = {
        grid = {
          cell_size = 16;
          major_interval = 4;
          visible = true;
        };
        schema_version = 2;
        widget.desktop-widget-0000000000000005 = {
          box_height = 288.0;
          box_width = 528.0;
          cx = 1640.0;
          cy = 924.0;
          output = "DVI-I-1";
          placement_height = 1080.0;
          placement_width = 1920.0;
          rotation = 0.0;
          settings = {
            background = true;
            background_color = "surface";
            background_opacity = 0.29999999999999999;
            background_radius = 10;
            description = "Боитесь что то сделать?         сделайте по приколу.                 не получится - будет прикол.    получится - будет ебааать прикол. кому похуй - тот неуязвим.";
            opacity = 0.70000000000000007;
            title = "приколы";
          };
          type = "label";
        };
        widget_order = [ "desktop-widget-0000000000000005" ];
      };
      dock = {
        auto_hide = false;
        background_opacity = 0.079999998211860657;
        border = "primary";
        border_width = 3.0;
        concave_edge_corners = false;
        enabled = true;
        layer = "overlay";
        margin_edge = 8;
        shadow = false;
        show_dots = true;
        smart_auto_hide = true;
      };
      lockscreen = {
        blurred_desktop = true;
        fingerprint = false;
      };
      lockscreen_widgets = {
        enabled = false;
        grid = {
          cell_size = 16;
          major_interval = 4;
          visible = true;
        };
        schema_version = 2;
        widget."lockscreen-login-box@DVI-I-1" = {
          box_height = 196.0;
          box_width = 810.0;
          cx = 960.0;
          cy = 898.0;
          output = "DVI-I-1";
          placement_height = 1080.0;
          placement_width = 1920.0;
          rotation = 0.0;
          settings = {
            background_color = "surface_container";
            background_opacity = 0.88;
            background_radius = 12.0;
            center_password_text = false;
            input_opacity = 1.0;
            input_radius = 6.0;
            layout = "regular";
            show_caps_lock = true;
            show_keyboard_layout = true;
            show_login_button = true;
            show_media = true;
            show_session_buttons = true;
            show_unlock_hint = true;
            show_weather = true;
          };
          type = "login_box";
        };
        widget_order = [ "lockscreen-login-box@DVI-I-1" ];
      };
      notification.position = "top_center";
      osd.position = "top_center";
      plugin_settings = {
        # "noctalia/mpvpaper".video_directory = "/home/kasiro/Downloads";
      };
      plugins = {
        auto_update = "all";
        enabled = [
          "noctalia/timer"
          "noctalia/wallhaven"
          # "noctalia/mpvpaper"
        ];
        source = [
          {
            kind = "git";
            location = "https://github.com/noctalia-dev/official-plugins";
            name = "official";
          }
          {
            kind = "git";
            location = "https://github.com/noctalia-dev/community-plugins";
            name = "community";
          }
          {
            kind = "git";
            location = "https://github.com/OHMCFXG/noctalia-plugins.git";
            name = "personal";
          }
        ];
      };
      shell = {
        avatar_path = "/home/kasiro/Downloads/avatars/_ (1).jpeg";
        font_family = "FiraCode Nerd Font";
        launcher.pinned = [
          "obsidian"
          "chromium-browser"
          "com.mitchellh.ghostty"
          "chrome-jaadefahflmkfinoajcpnhcejikckjdh-Default"
          "org.gnome.Nautilus"
          "chrome-hmjcdonmhijmnefklekckjkeoknbiipb-Default"
          "org.telegram.desktop"
          "kitty"
          "chrome-callopjomjkljkgpgnflciibleibpnbp-Default"
          "Happ"
          "chrome-bknofkbphlmjdamhfgnibeebjmfjklfh-Default"
          "com.ayugram.desktop"
          "Kimi"
          "btop"
          "net.lutris.Lutris"
          "md.obsidian.Obsidian"
          "zed"
        ];
        panel = {
          control_center_placement = "attached";
          control_center_position = "center";
          launcher_placement = "floating";
          shadow = false;
        };
        password_style = "random";
        popup_shadows = false;
        screen_time_enabled = true;
        screenshot.show_cursor = true;
        settings_window_translucent = true;
      };
      theme = {
        builtin = "Noctalia";
        community_palette = "Ayu Red";
        custom_palette = "ab5idxtz-ts";
        mode = "dark";
        source = "custom";
        templates.builtin_ids = [
          "alacritty"
          "btop"
          "cava"
          "gtk3"
          "gtk4"
          "ghostty"
          "hyprland"
          "kcolorscheme"
          "qt"
        ];
        wallpaper_scheme = "m3-rainbow";
      };
      wallpaper.directory = "/home/kasiro/Downloads/wallpapers";
      weather.enabled = false;
      widget = {
        audio_visualizer = {
          bands = 17;
          centered = false;
          mirrored = false;
        };
        bar.type = "noctalia/timer:bar";
        battery.enabled = false;
        bluetooth.enabled = false;
        control-center.enabled = false;
        mpvpaper.type = "noctalia/mpvpaper:mpvpaper";
        recorder.type = "noctalia/screen_recorder:recorder";
        wallhaven.type = "noctalia/wallhaven:wallhaven";
      };
    };
  };

  # Шрифты
  fonts.fontconfig.enable = true;
  home.packages = with pkgs; [
    xrdb
    xrandr
    xsetroot
    xprop
    xwininfo
    xdg-utils
  ];

  # XDG порталы (только gtk: hyprland-портал уже даёт NixOS-модуль)
  xdg.portal = {
    enable = lib.mkForce true;
    extraPortals = with pkgs; [
      xdg-desktop-portal-gtk
    ];
    configPackages = with pkgs; [
      noctalia
    ];
  };

  # Конфигурационные файлы
  xdg.configFile = {
    # Hyprlock конфиг
    "hypr/hyprlock.conf".source = ./hyprland/hyprlock.conf;
  };
}
