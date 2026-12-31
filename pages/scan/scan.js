const app = getApp()
const ble = require('../../utils/ble.js')
const adv = require('../../utils/adv.js')
const signal = require('../../utils/signal.js')
const privacy = require('../../utils/privacy.js')

// 设备多的时候 600ms 全量刷新会明显卡顿，放宽到 1.2s 并配合分页渲染
const REFRESH_INTERVAL = 1200
const PAGE_SIZE = 30

function signalLevel(rssi) {
  if (rssi >= -55) return 4
  if (rssi >= -70) return 3
  if (rssi >= -85) return 2
  return 1
}

function buildBars(rssi) {
  const level = signalLevel(rssi)
  return [1, 2, 3, 4].map(function (n) {
    return { on: n <= level, h: 10 + n * 5 }
  })
}

function buildSubtitle(info) {
  const parts = []
  if (info.serviceLabels.length) parts.push(info.serviceLabels.slice(0, 2).join('、'))
  if (info.manufacturer) parts.push('厂商 ' + info.manufacturer)
  // 「不可连接」由卡片上的「仅广播」徽标表达，这里不再重复
  if (!parts.length) parts.push('无广播服务信息')
  return parts.join(' · ')
}

function noticeActionText(kind) {
  if (kind === 'permission') return '去设置'
  if (kind === 'privacy') return '重新授权'
  return '重试'
}

function ensureLocation() {
  return new Promise(function (resolve) {
    // 演示模式不调用任何真实蓝牙 / 隐私接口，无需定位授权
    if (app.getSettings().demoMode) {
      resolve()
      return
    }
    let platform = ''
    try {
      platform = (wx.getSystemInfoSync().platform || '').toLowerCase()
    } catch (e) {
      platform = ''
    }
    if (platform !== 'android') {
      resolve()
      return
    }
    wx.getSetting({
      success: function (res) {
        const setting = (res.authSetting || {})['scope.userLocation']
        if (setting !== true) {
          wx.authorize({ scope: 'scope.userLocation', complete: function () { resolve() } })
        } else {
          resolve()
        }
      },
      fail: function () { resolve() }
    })
  })
}

Page({
  data: {
    devices: [],
    scanning: false,
    keyword: '',
    rssiThreshold: -95,
    onlyConnectable: false,
    favoritesOnly: false,
    notice: '',
    noticeKind: '',
    noticeAction: '重试',
    demoMode: false,
    expandedId: '',
    total: 0,
    matched: 0,
    displayLimit: PAGE_SIZE,
    connected: false,
    connectedId: '',
    connectedName: ''
  },

  onLoad: function () {
    this._raw = {}
    this._dirty = false
    this._unsub = []
    this._unsub.push(ble.on('devices', this.onDevicesFound.bind(this)))
    this._unsub.push(ble.on('state', this.onStateChange.bind(this)))
    this._unsub.push(ble.on('adapter', this.onAdapterChange.bind(this)))
    this._timer = setInterval(this.flush.bind(this), REFRESH_INTERVAL)
    const s = app.getSettings()
    this.setData({
      rssiThreshold: s.rssiThreshold,
      onlyConnectable: s.onlyConnectable,
      favoritesOnly: s.favoritesOnly
    })
  },

  onShow: function () {
    this._keepScanning = false
    this._dirty = true
    this.setData({ demoMode: !!app.getSettings().demoMode })
    this.syncConnection()
    // 已连接设备时不自动扫描：连接中扫描既耗电，在部分 Android 机型上还会影响连接稳定性
    if (this.data.connected) {
      this.setData({ scanning: false })
    } else {
      this.startScan()
    }
  },

  onHide: function () {
    this.clearScanTimer()
    // 跳到信号曲线页时保持扫描，否则曲线会停止更新
    if (!this._keepScanning) ble.stopScan()
  },

  onUnload: function () {
    if (this._timer) clearInterval(this._timer)
    this.clearScanTimer()
    this._unsub.forEach(function (fn) { fn() })
    this._unsub = []
    // 不在这里 release：蓝牙适配器与连接属于全局状态，
    // 只有演示模式切换时才整体释放，避免返回扫描页就把连接关掉
  },

  onPullDownRefresh: function () {
    this.startScan(true)
    wx.stopPullDownRefresh()
  },

  onReachBottom: function () {
    if (this.data.devices.length >= this.data.matched) return
    this.setData({ displayLimit: this.data.displayLimit + PAGE_SIZE })
    this._dirty = true
    this.flush()
  },

  clearScanTimer: function () {
    if (this._scanTimer) {
      clearTimeout(this._scanTimer)
      this._scanTimer = null
    }
  },

  syncConnection: function () {
    const st = ble.getState()
    const connected = st.connection === 'connected'
    let name = ''
    if (connected) {
      const active = app.getActiveDevice() || {}
      const raw = this._raw[st.deviceId]
      name = (active.deviceId === st.deviceId && active.name) || (raw && raw.name) || '未命名设备'
    }
    this.setData({
      connected: connected,
      connectedId: connected ? st.deviceId : '',
      connectedName: name
    })
  },

  onStateChange: function (state) {
    this.setData({ scanning: state.scanning })
    this.syncConnection()
  },

  onAdapterChange: function (res) {
    if (!res.available) {
      this.setData({ notice: '系统蓝牙已关闭，请打开蓝牙后重试', noticeKind: 'retry', noticeAction: '重试' })
    } else {
      this.setData({ notice: '', noticeKind: '', noticeAction: '重试' })
    }
  },

  onDevicesFound: function (devices) {
    const now = Date.now()
    for (let i = 0; i < devices.length; i++) {
      const d = devices[i]
      const prev = this._raw[d.deviceId] || {}
      this._raw[d.deviceId] = {
        deviceId: d.deviceId,
        name: d.name || prev.name || '',
        RSSI: typeof d.RSSI === 'number' ? d.RSSI : (prev.RSSI || -127),
        connectable: d.connectable !== false,
        advertisData: d.advertisData || prev.advertisData,
        localName: d.localName || prev.localName,
        advertisServiceUUIDs: d.advertisServiceUUIDs || prev.advertisServiceUUIDs || [],
        serviceData: d.serviceData || prev.serviceData,
        manufacturerData: d.manufacturerData || prev.manufacturerData,
        lastSeen: now
      }
    }
    this._dirty = true
  },

  flush: function () {
    if (!this._dirty) return
    this._dirty = false
    const keyword = (this.data.keyword || '').trim().toLowerCase()
    const threshold = this.data.rssiThreshold
    const onlyConnectable = this.data.onlyConnectable
    const favoritesOnly = this.data.favoritesOnly
    const expandedId = this.data.expandedId
    const now = Date.now()
    const list = []

    // 清理超过 60 秒未再广播的设备，避免列表无限增长
    Object.keys(this._raw).forEach(function (id) {
      if (now - this._raw[id].lastSeen > 60000) delete this._raw[id]
    }, this)

    Object.keys(this._raw).forEach(function (id) {
      const raw = this._raw[id]
      // 超过 30 秒未再收到广播的设备不再展示
      if (now - raw.lastSeen > 30000) return
      const info = adv.summarize(raw)
      if (keyword) {
        const haystack = (info.name + ' ' + id + ' ' + info.manufacturer).toLowerCase()
        if (haystack.indexOf(keyword) < 0) return
      }
      if (raw.RSSI < threshold) return
      if (onlyConnectable && !info.connectable) return
      if (favoritesOnly && !app.isFavorite(id)) return

      // 广播明细与趋势图只在展开的设备上渲染，
      // 避免几十台设备时每次刷新都推送大量无用数据
      const expanded = id === expandedId

      list.push({
        deviceId: id,
        name: info.name,
        rssi: raw.RSSI,
        rssiText: raw.RSSI + ' dBm',
        bars: buildBars(raw.RSSI),
        favorite: app.isFavorite(id),
        connectable: info.connectable,
        subtitle: buildSubtitle(info),
        serviceLabels: info.serviceLabels,
        manufacturer: info.manufacturer,
        localName: info.localName,
        txPower: info.txPower,
        rawHex: expanded ? info.rawHex : '',
        adv: expanded ? info.adv : [],
        serviceData: expanded ? info.serviceData : [],
        spark: expanded ? signal.spark(id, 24) : []
      })
    }, this)

    list.sort(function (a, b) { return b.rssi - a.rssi })
    // 只渲染前 displayLimit 条，触底再加载，避免几百台设备时一次 setData 整棵列表
    this.setData({
      devices: list.slice(0, this.data.displayLimit),
      total: Object.keys(this._raw).length,
      matched: list.length
    })
  },

  startScan: function (force) {
    const that = this
    // 隐私接口（蓝牙 / 定位 / 剪贴板）必须先同步用户同意状态，
    // 否则首次 openBluetoothAdapter 会直接失败且不会自动重试
    const gatePromise = app.getSettings().demoMode
      ? Promise.resolve({ ok: true, kind: '', message: '' })
      : privacy.ensure()
    gatePromise.then(function (gate) {
      if (!gate.ok) {
        that.setData({
          notice: gate.message,
          noticeKind: gate.kind,
          noticeAction: noticeActionText(gate.kind),
          scanning: false
        })
        return null
      }
      return ensureLocation().then(function () {
        const s = app.getSettings()
        return ble.startScan({ allowDuplicates: s.allowDuplicates })
      }).then(function () {
        if (force) {
          that._raw = {}
          that._dirty = true
          that.flush()
        }
        that.setData({ notice: '', noticeKind: '', noticeAction: '重试', scanning: true })
        that.clearScanTimer()
        const timeout = Number(app.getSettings().scanTimeout) || 0
        if (timeout > 0) {
          that._scanTimer = setTimeout(function () {
            ble.stopScan()
            wx.showToast({ title: '扫描已自动停止', icon: 'none' })
          }, timeout * 1000)
        }
        return null
      })
    }).catch(function (err) {
      const privacyHint = privacy.describe(err)
      let hint = privacyHint || ble.describeError(err)
      let kind = 'retry'
      if (privacyHint) {
        kind = /未配置|声明/.test(privacyHint) ? 'config' : 'privacy'
      } else if (err.errCode === 10001) {
        hint = '系统蓝牙未开启或设备不支持 BLE，请打开蓝牙后重试'
      } else if (/location|定位/i.test(hint)) {
        hint = 'Android 需要定位权限与定位开关，请授权后重试'
        kind = 'permission'
      }
      that.setData({
        notice: hint,
        noticeKind: kind,
        noticeAction: noticeActionText(kind),
        scanning: false
      })
    })
  },

  onNoticeAction: function () {
    // 只有系统权限类问题才跳小程序设置页；隐私与蓝牙不可用都靠重试解决
    if (this.data.noticeKind === 'permission') {
      this.openSystemSettings()
      return
    }
    this.setData({ notice: '', noticeKind: '', noticeAction: '重试' })
    this.startScan()
  },

  toggleScan: function () {
    if (this.data.scanning) {
      this.clearScanTimer()
      ble.stopScan()
    } else {
      this.startScan()
    }
  },

  onSearch: function (e) {
    this.setData({ keyword: e.detail.value, displayLimit: PAGE_SIZE })
    this._dirty = true
    this.flush()
  },

  clearKeyword: function () {
    this.setData({ keyword: '', displayLimit: PAGE_SIZE })
    this._dirty = true
    this.flush()
  },

  resetFilters: function () {
    app.saveSettings({ rssiThreshold: -95, onlyConnectable: false, favoritesOnly: false })
    this.setData({ rssiThreshold: -95, onlyConnectable: false, favoritesOnly: false, displayLimit: PAGE_SIZE })
    this._dirty = true
    this.flush()
  },

  toggleFavorites: function () {
    const next = !this.data.favoritesOnly
    app.saveSettings({ favoritesOnly: next })
    this.setData({ favoritesOnly: next, displayLimit: PAGE_SIZE })
    this._dirty = true
    this.flush()
  },

  toggleConnectable: function () {
    const next = !this.data.onlyConnectable
    app.saveSettings({ onlyConnectable: next })
    this.setData({ onlyConnectable: next, displayLimit: PAGE_SIZE })
    this._dirty = true
    this.flush()
  },

  toggleStrong: function () {
    const next = this.data.rssiThreshold <= -95 ? -70 : -95
    app.saveSettings({ rssiThreshold: next })
    this.setData({ rssiThreshold: next, displayLimit: PAGE_SIZE })
    this._dirty = true
    this.flush()
  },

  toggleFavorite: function (e) {
    const id = e.currentTarget.dataset.deviceid
    app.toggleFavorite(id)
    this._dirty = true
    this.flush()
  },

  toggleExpand: function (e) {
    const id = e.currentTarget.dataset.deviceid
    this.setData({ expandedId: this.data.expandedId === id ? '' : id })
    // 明细字段只在展开时下发，展开后需要立刻补一次数据
    this._dirty = true
    this.flush()
  },

  openDevice: function (e) {
    const id = e.currentTarget.dataset.deviceid
    const device = this.data.devices.filter(function (d) { return d.deviceId === id })[0]
    if (!device) return
    app.setActiveDevice(device)
    wx.navigateTo({ url: '/pages/conn/conn?deviceId=' + encodeURIComponent(id) })
  },

  openConnected: function () {
    const id = this.data.connectedId
    if (!id) return
    const prev = app.getActiveDevice() || {}
    app.setActiveDevice({
      deviceId: id,
      name: this.data.connectedName,
      rssi: prev.deviceId === id ? prev.rssi : undefined
    })
    wx.navigateTo({ url: '/pages/conn/conn?deviceId=' + encodeURIComponent(id) })
  },

  disconnectConnected: function () {
    const that = this
    ble.closeConnection().then(function () {
      that.syncConnection()
      that.setData({ notice: '', noticeKind: '', noticeAction: '重试' })
      that.startScan()
    })
  },

  openSignal: function (e) {
    const id = e.currentTarget.dataset.deviceid
    const device = this.data.devices.filter(function (d) { return d.deviceId === id })[0]
    if (!device) return
    app.setActiveDevice(device)
    this._keepScanning = true
    wx.navigateTo({ url: '/pages/signal/signal?deviceId=' + encodeURIComponent(id) })
  },

  noop: function () {},

  openSystemSettings: function () {
    if (wx.openSetting) {
      wx.openSetting({ complete: function () {} })
    } else {
      wx.showToast({ title: '请在系统设置中开启蓝牙与定位', icon: 'none' })
    }
  }
})
