const app = getApp()
const ble = require('../../utils/ble.js')
const logger = require('../../utils/logger.js')
const commandStore = require('../../utils/commands.js')
const macroStore = require('../../utils/macros.js')

const FORMATS = ['HEX', 'UTF8', 'DEC', 'BIN']

// slider / switch 的颜色是组件属性，不能用 CSS 变量，只能按当前主题取色
const BRAND = { light: '#185FA5', dark: '#2E7FC4' }

function brandColor() {
  try {
    const info = wx.getAppBaseInfo ? wx.getAppBaseInfo() : wx.getSystemInfoSync()
    return info.theme === 'dark' ? BRAND.dark : BRAND.light
  } catch (e) {
    return BRAND.light
  }
}

Page({
  data: {
    formats: FORMATS,
    settings: {},
    brandColor: BRAND.light,
    logCount: 0,
    favoriteCount: 0,
    commandCount: 0,
    macroCount: 0
  },

  onLoad: function () {
    const that = this
    this._onTheme = function () { that.sync() }
    if (wx.onThemeChange) wx.onThemeChange(this._onTheme)
    this.sync()
  },

  onShow: function () {
    this.sync()
  },

  onUnload: function () {
    if (wx.offThemeChange && this._onTheme) wx.offThemeChange(this._onTheme)
  },

  sync: function () {
    this.setData({
      settings: app.getSettings(),
      brandColor: brandColor(),
      logCount: logger.list().length,
      favoriteCount: app.getFavorites().length,
      commandCount: commandStore.count(),
      macroCount: macroStore.list().length
    })
  },

  update: function (patch) {
    const s = app.saveSettings(patch)
    this.setData({ settings: s })
  },

  onRssi: function (e) {
    this.update({ rssiThreshold: Number(e.detail.value) })
  },

  onTimeout: function (e) {
    this.update({ scanTimeout: Number(e.detail.value) })
  },

  onMtu: function (e) {
    const mtu = Number(e.detail.value)
    this.update({ mtu: mtu })
    ble.configure({ mtu: mtu })
  },

  onDuplicates: function (e) {
    this.update({ allowDuplicates: e.detail.value })
  },

  onFormat: function (e) {
    this.update({ defaultFormat: e.currentTarget.dataset.format })
  },

  onDemoMode: function (e) {
    const value = !!e.detail.value
    const that = this
    // setDemoMode 内部会先按当前传输层释放适配器 / 定时器，再切换，避免关不干净
    ble.setDemoMode(value).then(function () {
      app.saveSettings({ demoMode: value })
      that.sync()
      wx.showToast({ title: value ? '演示模式已开启' : '演示模式已关闭', icon: 'none' })
    })
  },

  gotoHelp: function () {
    wx.navigateTo({ url: '/pages/help/help' })
  },

  clearLogs: function () {
    const that = this
    wx.showModal({
      title: '清空日志',
      content: '将删除全部本地通信日志，此操作不可撤销。',
      success: function (res) {
        if (!res.confirm) return
        logger.clear()
        that.sync()
        wx.showToast({ title: '已清空', icon: 'success' })
      }
    })
  },

  clearFavorites: function () {
    const that = this
    wx.showModal({
      title: '清空收藏',
      content: '将移除所有已收藏的设备，此操作不可撤销。',
      success: function (res) {
        if (!res.confirm) return
        app.clearFavorites()
        that.sync()
        wx.showToast({ title: '已清空', icon: 'success' })
      }
    })
  },

  clearLibrary: function () {
    const that = this
    wx.showModal({
      title: '清空调试库',
      content: '将删除全部常用命令与宏序列，此操作不可撤销。',
      success: function (res) {
        if (!res.confirm) return
        commandStore.clear()
        macroStore.clear()
        that.sync()
        wx.showToast({ title: '已清空', icon: 'success' })
      }
    })
  },

  reset: function () {
    const that = this
    wx.showModal({
      title: '恢复默认设置',
      content: '扫描阈值、MTU、格式等将恢复默认值。',
      success: function (res) {
        if (!res.confirm) return
        const s = app.resetSettings()
        ble.configure({ mtu: s.mtu })
        that.sync()
        wx.showToast({ title: '已恢复', icon: 'success' })
      }
    })
  }
})
