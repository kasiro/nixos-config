{pkgs, ... }: {
  programs.chromium = {
    enable = true;
    package = pkgs.chromium.override {
      enableWideVine = true;
    };
    commandLineArgs = [
      "--ozone-platform=wayland"      # Нативный Wayland (не XWayland)
      "--password-store=basic"         # Хранилище паролей v10, независимо от keyring
      "--gtk-version=4"                # Принудительно GTK4
    ];
    extensions = [
      { id = "omghfjlpggmjjaagoclmmobgdodcjboh"; } # vpn
      { id = "nbhcbdghjpllgmfilhnhkllmkecfmpld"; } # js and css inject
      { id = "hkgfoiooedgoejojocmhlaklaeopbecg"; } # picture in picture
      { id = "jephanpkonkmnkekmlkcijdjgniikppl"; } # vknext
      { id = "gighmmpiobklfepjocnamgkkbiglidom"; } # adblock
      { id = "khaeoloooombmngooihcajknfhcadpko"; } # type back
      { id = "agddafeppiiohhalnjfhcfjemjjcgmcb"; } # save image as type
      { id = "mcdflhheeodfhpjfdoionknnnplbojoa"; } # bentotabs (мультиаккаунт/группы как в firefox)
    ];
  };

  xdg.desktopEntries = {
    deepseek = {
      name = "webapp-deepseek";
      exec = "${pkgs.chromium}/bin/chromium --app=https://chat.deepseek.com/ --class=webapp-deepseek";
      icon = "chromium"; # или путь к иконке
      terminal = false;
      categories = [ "Network" "InstantMessaging" ];
      settings.StartupWMClass = "webapp-deepseek";
    };

    youtube = {
      name = "webapp-youtube";
      exec = "${pkgs.chromium}/bin/chromium --app=https://youtube.com/ --class=webapp-youtube";
      icon = "chromium"; # или путь к иконке
      terminal = false;
      categories = [ "Network" "AudioVideo" ];
      settings.StartupWMClass = "webapp-youtube";
    };

    max = {
      name = "webapp-max";
      exec = "${pkgs.chromium}/bin/chromium --app=https://web.max.ru/ --class=webapp-max";
      icon = "chromium"; # или путь к иконке
      terminal = false;
      categories = [ "Network" "InstantMessaging" ];
      settings.StartupWMClass = "webapp-max";
    };

    onecompiler = {
      name = "webapp-onecompiler";
      exec = "${pkgs.chromium}/bin/chromium --app=https://onecompiler.com/chat/ --class=webapp-onecompiler";
      icon = "chromium"; # или путь к иконке
      terminal = false;
      categories = [ "Network" "InstantMessaging" ];
      settings.StartupWMClass = "webapp-onecompiler";
    };

    minimax = {
      name = "webapp-minimax";
      exec = "${pkgs.chromium}/bin/chromium --app=https://agent.minimax.io/ --class=webapp-minimax";
      icon = "chromium"; # или путь к иконке
      terminal = false;
      categories = [ "Network" "InstantMessaging" ];
      settings.StartupWMClass = "webapp-minimax";
    };
  };

  home.sessionVariables = {
    GTK_USE_PORTAL = "1";
    XDG_USE_PORTAL = "1";
  };
}
#
