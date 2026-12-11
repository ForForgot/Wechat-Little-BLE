const ble = require('./utils/ble.js')
const logger = require('./utils/logger.js')
const signal = require('./utils/signal.js')

const SETTINGS_KEY = 'ble_settings'
const FAVORITES_KEY = 'ble_favorites'

// 存储配额不足或被系统回收时 setStorageSync 会抛错，不能让一次点击把页面带崩
function persist(key, value) {
  try {
    wx.setStorageSync(key, value)
    return true
  } catch (e) {
    logger.warn('storage', '写入 ' + key + ' 失败：' + (e && e.errMsg ? e.errMsg : '配额不足'))
    return false
  }
}

const DEFAULT_SETTINGS = {
  rssiThreshold: -95,
  onlyConnectable: false,
  favoritesOnly: false,
  allowDuplicates: true,
  defaultFormat: 'HEX',
  mtu: 23,
  scanTimeout: 12,
  demoMode: false
}

App({
  globalData: {
    ble: ble,
    logger: logger,
    signal: signal,
    settings: DEFAULT_SETTINGS,
    favorites: [],
    activeDevice: null,
    lastTarget: { serviceUuid: '', characteristicUuid: '' }
  },

  onLaunch: function () {
    const saved = wx.getStorageSync(SETTINGS_KEY) || {}
    this.globalData.settings = Object.assign({}, DEFAULT_SETTINGS, saved)
    this.globalData.favorites = wx.getStorageSync(FAVORITES_KEY) || []
    ble.configure({ mtu: this.globalData.settings.mtu })
    ble.setDemoMode(!!this.globalData.settings.demoMode)
    logger.info('system', '小程序启动')
  },

  getSettings: function () {
    return this.globalData.settings
  },

  saveSettings: function (patch) {
    this.globalData.settings = Object.assign({}, this.globalData.settings, patch)
    persist(SETTINGS_KEY, this.globalData.settings)
    return this.globalData.settings
  },

  getFavorites: function () {
    return this.globalData.favorites
  },

  isFavorite: function (deviceId) {
    return this.globalData.favorites.indexOf(deviceId) >= 0
  },

  toggleFavorite: function (deviceId) {
    const list = this.globalData.favorites.slice()
    const index = list.indexOf(deviceId)
    if (index >= 0) {
      list.splice(index, 1)
    } else {
      list.push(deviceId)
    }
    this.globalData.favorites = list
    persist(FAVORITES_KEY, list)
    return index < 0
  },

  resetSettings: function () {
    this.globalData.settings = Object.assign({}, DEFAULT_SETTINGS)
    persist(SETTINGS_KEY, this.globalData.settings)
    // 演示模式是 ble 的运行态，只改存储会让开关显示关闭但仍在出模拟设备
    ble.setDemoMode(!!this.globalData.settings.demoMode)
    return this.globalData.settings
  },

  clearFavorites: function () {
    this.globalData.favorites = []
    persist(FAVORITES_KEY, [])
  },

  setLastTarget: function (serviceUuid, characteristicUuid) {
    this.globalData.lastTarget = {
      serviceUuid: serviceUuid || '',
      characteristicUuid: characteristicUuid || ''
    }
  },

  getLastTarget: function () {
    return this.globalData.lastTarget
  },

  setActiveDevice: function (device) {
    this.globalData.activeDevice = device
  },

  getActiveDevice: function () {
    return this.globalData.activeDevice
  }
})
