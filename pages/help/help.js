const app = getApp()
const ble = require('../../utils/ble.js')

Page({
  data: {
    demoMode: false
  },

  onShow: function () {
    this.setData({ demoMode: !!app.getSettings().demoMode })
  },

  enableDemo: function () {
    const that = this
    // 与设置页共用同一条切换路径：先释放当前传输层，再进入演示模式
    ble.setDemoMode(true).then(function () {
      app.saveSettings({ demoMode: true })
      that.setData({ demoMode: true })
      wx.showToast({ title: '演示模式已开启', icon: 'success' })
      setTimeout(function () {
        wx.switchTab({ url: '/pages/scan/scan' })
      }, 600)
    })
  },

  gotoSettings: function () {
    wx.switchTab({ url: '/pages/settings/settings' })
  }
})
