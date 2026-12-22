# zram swap (основной swap системы)
{ ... }:
{
  zramSwap = {
    enable = true;
    algorithm = "zstd";
    memoryPercent = 75;
    priority = 100;
  };

  # Оптимизация ядра под zram + медленный HDD
  boot.kernel.sysctl = {
    "vm.swappiness" = 150;
    "vm.watermark_boost_factor" = 0;
    "vm.watermark_scale_factor" = 125;
    "vm.page-cluster" = 0;
    "vm.vfs_cache_pressure" = 50;

    # Абсолютные лимиты грязного кэша (байты приоритетнее *_ratio)
    "vm.dirty_background_bytes" = 128 * 1024 * 1024;
    "vm.dirty_bytes" = 384 * 1024 * 1024;
    "vm.dirty_writeback_centisecs" = 1000;
    "vm.dirty_expire_centisecs" = 3000;
  };
}
