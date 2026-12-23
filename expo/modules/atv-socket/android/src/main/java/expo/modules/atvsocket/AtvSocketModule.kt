package expo.modules.atvsocket

import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

private class Link(val socket: Socket, val writer: ExecutorService)

/**
 * Plain TCP connections for the Apple TV link. Bytes cross to JavaScript as base64 text:
 * "onData" carries what the television sent, "onClose" says the connection ended.
 */
class AtvSocketModule : Module() {
  private val links = ConcurrentHashMap<Int, Link>()
  private val nextId = AtomicInteger(1)

  override fun definition() = ModuleDefinition {
    Name("AtvSocket")

    Events("onData", "onClose")

    AsyncFunction("open") { host: String, port: Int, timeoutMs: Int, promise: Promise ->
      connect(host, port, timeoutMs, promise)
    }

    AsyncFunction("write") { id: Int, data: String ->
      send(id, data)
    }

    AsyncFunction("close") { id: Int ->
      drop(id)
    }

    OnDestroy {
      for (id in links.keys.toList()) {
        drop(id)
      }
    }
  }

  private fun connect(host: String, port: Int, timeoutMs: Int, promise: Promise) {
    Thread {
      val socket = Socket()
      try {
        socket.tcpNoDelay = true
        socket.connect(InetSocketAddress(host, port), timeoutMs)
        val id = nextId.getAndIncrement()
        links[id] = Link(socket, Executors.newSingleThreadExecutor())
        promise.resolve(id)
        read(id, socket)
      } catch (error: Exception) {
        closeQuietly(socket)
        promise.reject("ERR_UNREACHABLE", "unreachable", error)
      }
    }.start()
  }

  private fun send(id: Int, data: String) {
    val link = links[id] ?: return
    val bytes = Base64.decode(data, Base64.DEFAULT)
    link.writer.execute {
      try {
        val out = link.socket.getOutputStream()
        out.write(bytes)
        out.flush()
      } catch (error: Exception) {
        closeQuietly(link.socket)
      }
    }
  }

  private fun read(id: Int, socket: Socket) {
    val buffer = ByteArray(16384)
    try {
      val input = socket.getInputStream()
      while (true) {
        val count = input.read(buffer)
        if (count < 0) {
          break
        }
        if (count > 0) {
          val data = Base64.encodeToString(buffer, 0, count, Base64.NO_WRAP)
          sendEvent("onData", mapOf("id" to id, "data" to data))
        }
      }
    } catch (error: Exception) {
      // A broken connection ends the same way as a closed one.
    }
    drop(id)
    try {
      sendEvent("onClose", mapOf("id" to id))
    } catch (error: Exception) {
      // The app is shutting down; nobody is listening.
    }
  }

  private fun drop(id: Int) {
    val link = links.remove(id)
    if (link != null) {
      closeQuietly(link.socket)
      link.writer.shutdown()
    }
  }

  private fun closeQuietly(socket: Socket) {
    try {
      socket.close()
    } catch (error: Exception) {
      // Already closed.
    }
  }
}
