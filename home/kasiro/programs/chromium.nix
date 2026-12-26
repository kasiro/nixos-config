{pkgs, ... }:
let
  mkWebapp = { name, url, categories ? ["Network"], icon ? "chromium" }: {
    name = "webapp-${name}";
    exec = "\"${pkgs.chromium}/bin/chromium\" \"--app=${url}\" \"--class=webapp-${name}\"";
    icon = icon;
    terminal = false;
    categories = categories;
    settings.StartupWMClass = "webapp-${name}";
  };
in
{
  programs.chromium = {
    enable = true;
    package = pkgs.chromium.override {
      enableWideVine = true;
    };
    commandLineArgs = [
      "--ozone-platform=wayland" # Нативный Wayland (не XWayland)
      "--gtk-version=4" # Принудительно GTK4
    ];
    extensions = [
      { id = "nbhcbdghjpllgmfilhnhkllmkecfmpld"; } # js and css inject
      { id = "hkgfoiooedgoejojocmhlaklaeopbecg"; } # picture in picture
      { id = "jephanpkonkmnkekmlkcijdjgniikppl"; } # vknext
      { id = "gighmmpiobklfepjocnamgkkbiglidom"; } # adblock
      { id = "khaeoloooombmngooihcajknfhcadpko"; } # type back
      { id = "dpacanjfikmhoddligfbehkpomnbgblf"; } # AHA music
      { id = "hjilpkmlcpnlaimhaedgnljddlnneipg"; } # vk music (Next)
      { id = "edibdbjcniadpccecjdfdjjppcpchdlm"; } # i still dont have about cookies
      { id = "kdlcjggeebgpafggbljkibkjcdfkejnc"; } # easy qr
      # { id = "agddafeppiiohhalnjfhcfjemjjcgmcb"; } # save image as type
      { id = "mcdflhheeodfhpjfdoionknnnplbojoa"; } # bentotabs (мультиаккаунт/группы как в firefox)
      { id = "mgpdnhlllbpncjpgokgfogidhoegebod"; } # photo show
    ];
  };

  xdg.desktopEntries = {
    deepseek = mkWebapp {
      name = "deepseek";
      url = "https://chat.deepseek.com/";
      categories = [ "Network" ];
    };

    qwen = mkWebapp {
      name = "qwen";
      url = "https://chat.qwen.ai/";
      categories = [ "Network" ];
    };

    kimi = mkWebapp {
      name = "kimi";
      url = "https://www.kimi.ai/";
      categories = [ "Network" ];
    };

    nixsearch = mkWebapp {
      name = "nixsearch";
      url = "https://search.nixos.org/packages";
      categories = [ "Network" ];
    };

    youtube = mkWebapp {
      name = "youtube";
      url = "https://youtube.com/";
      categories = [ "Network" "AudioVideo" ];
    };

    max = mkWebapp {
      name = "max";
      url = "https://web.max.ru/";
      categories = [ "Network" ];
    };

    vk = mkWebapp {
      name = "vk";
      url = "https://vk.ru/";
      categories = [ "Network" ];
    };

    vkmusic = mkWebapp {
      name = "vkmusic";
      url = "chrome-extension://hjilpkmlcpnlaimhaedgnljddlnneipg/popup.html";
      categories = [ "Network" ];
    };

    onecompiler = mkWebapp {
      name = "onecompiler";
      url = "https://onecompiler.com/chat/";
      categories = [ "Network" ];
    };
    
    minimax = mkWebapp {
      name = "minimax";
      url = "https://agent.minimax.io/";
      categories = [ "Network" ];
    };

    senkuro = mkWebapp {
      name = "senkuro";
      url = "https://senkuro.me/";
      categories = [ "Network" ];
    };

   wildberries = mkWebapp {
      name = "wildberries";
      url = "https://www.wildberries.ru/";
      categories = [ "Network" ];
    };
  };

  home.sessionVariables = {
    GTK_USE_PORTAL = "1";
    XDG_USE_PORTAL = "1";
  };
}
